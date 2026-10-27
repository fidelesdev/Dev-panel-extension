#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::error::Error;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use tauri::menu::{Menu, MenuItem};
use tauri::path::BaseDirectory;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

const MAIN_WINDOW: &str = "main";
const SIDECAR_EVENT: &str = "sidecar-message";
const SHUTDOWN_LINE: &[u8] = b"{\"kind\":\"shutdown\"}\n";
/// Upper bound for the sidecar to stop every service before the app exits anyway.
const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(10);
const RESPAWN_DELAY: Duration = Duration::from_secs(1);
const DEVTOOLS_BROWSERS: [&str; 8] = [
    "google-chrome-stable",
    "google-chrome",
    "chromium",
    "chromium-browser",
    "brave",
    "brave-browser",
    "microsoft-edge-stable",
    "vivaldi-stable",
];

#[derive(Default)]
struct Sidecar {
    child: Mutex<Option<CommandChild>>,
    quitting: AtomicBool,
}

/// What agents should launch: the AppImage file itself (not its temporary mount), else this binary.
fn app_launcher_path() -> Option<std::ffi::OsString> {
    std::env::var_os("APPIMAGE").or_else(|| std::env::current_exe().ok().map(|exe| exe.into_os_string()))
}

fn spawn_sidecar(app: &AppHandle) -> Result<(), Box<dyn Error>> {
    let script = app.path().resolve("sidecar/sidecar.js", BaseDirectory::Resource)?;
    let mut args = vec![script.to_string_lossy().into_owned()];
    if let Some(launcher) = app_launcher_path() {
        args.push(format!("--app-exe={}", launcher.to_string_lossy()));
    }
    let (mut events, child) = app
        .shell()
        .sidecar("devpanel-node")?
        .args(args)
        .current_dir(app.path().home_dir()?)
        .spawn()?;
    *app.state::<Sidecar>().child.lock().map_err(|error| error.to_string())? = Some(child);

    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(event) = events.recv().await {
            match event {
                CommandEvent::Stdout(bytes) => {
                    let line = String::from_utf8_lossy(&bytes).trim_end().to_string();
                    if !line.is_empty() {
                        let _ = handle.emit(SIDECAR_EVENT, line);
                    }
                }
                CommandEvent::Stderr(bytes) => {
                    eprintln!("[sidecar] {}", String::from_utf8_lossy(&bytes).trim_end());
                }
                CommandEvent::Terminated(payload) => {
                    on_sidecar_exit(&handle, payload.code);
                    break;
                }
                _ => {}
            }
        }
    });
    Ok(())
}

fn on_sidecar_exit(app: &AppHandle, code: Option<i32>) {
    let state = app.state::<Sidecar>();
    if let Ok(mut guard) = state.child.lock() {
        *guard = None;
    }
    if state.quitting.load(Ordering::SeqCst) {
        app.exit(0);
        return;
    }
    eprintln!("[sidecar] exited unexpectedly (code {code:?}); restarting");
    let handle = app.clone();
    thread::spawn(move || {
        thread::sleep(RESPAWN_DELAY);
        match spawn_sidecar(&handle) {
            Ok(()) => {
                if let Some(window) = handle.get_webview_window(MAIN_WINDOW) {
                    let _ = window.eval("location.reload()");
                }
            }
            Err(error) => eprintln!("[sidecar] restart failed: {error}"),
        }
    });
}

/// Asks the sidecar to stop every service, then exits when it terminates (or on timeout).
fn quit(app: &AppHandle) {
    let state = app.state::<Sidecar>();
    if state.quitting.swap(true, Ordering::SeqCst) {
        return;
    }
    let sent = state
        .child
        .lock()
        .ok()
        .and_then(|mut guard| guard.as_mut().map(|child| child.write(SHUTDOWN_LINE).is_ok()))
        .unwrap_or(false);
    if !sent {
        app.exit(0);
        return;
    }
    let handle = app.clone();
    thread::spawn(move || {
        thread::sleep(SHUTDOWN_TIMEOUT);
        handle.exit(0);
    });
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Abrir DevPanel", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Sair (para todos os serviços)", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit_item])?;

    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("DevPanel")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main_window(app),
            "quit" => quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[tauri::command]
fn sidecar_send(state: State<'_, Sidecar>, line: String) -> Result<(), String> {
    let mut guard = state.child.lock().map_err(|error| error.to_string())?;
    let child = guard.as_mut().ok_or("DevPanel sidecar is not running")?;
    child
        .write(format!("{line}\n").as_bytes())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn open_devtools(url: String) -> Result<String, String> {
    if !url.starts_with("devtools://") {
        return Err("Only devtools:// URLs are allowed".into());
    }
    for browser in DEVTOOLS_BROWSERS {
        let spawned = Command::new(browser)
            .arg("--new-window")
            .arg(&url)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        match spawned {
            Ok(mut child) => {
                thread::spawn(move || {
                    let _ = child.wait();
                });
                return Ok(browser.to_string());
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(format!("{browser}: {error}")),
        }
    }
    Err("Nenhum navegador Chromium encontrado (Chrome, Chromium, Brave, Edge ou Vivaldi)".into())
}

/// `DevPanel --mcp`: stdio MCP bridge for AI agents, talking to the running app's sidecar.
fn run_mcp_bridge() -> i32 {
    let Ok(exe) = std::env::current_exe() else {
        eprintln!("[devpanel-mcp] cannot resolve the DevPanel executable");
        return 1;
    };
    let Some(exe_dir) = exe.parent() else {
        return 1;
    };
    let node = exe_dir.join("devpanel-node");
    let candidates = [
        exe_dir.join("../lib/DevPanel/sidecar/mcp.js"),
        exe_dir.join("sidecar/mcp.js"),
    ];
    let Some(script) = candidates.iter().find(|candidate| candidate.exists()) else {
        eprintln!("[devpanel-mcp] mcp.js not found next to {}", exe.display());
        return 1;
    };
    let app_exe = app_launcher_path().unwrap_or_else(|| exe.clone().into_os_string());

    let mut command = Command::new(node);
    command.arg(script).env("DEVPANEL_APP_EXE", app_exe);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        let error = command.exec();
        eprintln!("[devpanel-mcp] failed to start: {error}");
        1
    }
    #[cfg(not(unix))]
    {
        match command.status() {
            Ok(status) => status.code().unwrap_or(1),
            Err(error) => {
                eprintln!("[devpanel-mcp] failed to start: {error}");
                1
            }
        }
    }
}

fn has_flag(args: &[String], flag: &str) -> bool {
    args.iter().any(|arg| arg == flag)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if has_flag(&args, "--mcp") {
        std::process::exit(run_mcp_bridge());
    }
    let start_hidden = has_flag(&args, "--background");

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if !has_flag(&args, "--background") {
                show_main_window(app);
            }
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Sidecar::default())
        .invoke_handler(tauri::generate_handler![sidecar_send, open_devtools])
        .setup(move |app| {
            build_tray(app)?;
            spawn_sidecar(app.handle())?;
            if !start_hidden {
                show_main_window(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("failed to build DevPanel")
        .run(|app, event| {
            if let RunEvent::ExitRequested { api, .. } = event {
                if !app.state::<Sidecar>().quitting.load(Ordering::SeqCst) {
                    api.prevent_exit();
                    quit(app);
                }
            }
        });
}
