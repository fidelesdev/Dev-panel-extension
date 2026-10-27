import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  createRpcClient,
  mountDevPanel,
  parsePersistedState,
  type HostBridge,
  type TerminalTypography,
} from "@devpanel/ui";
import "./theme.css";

const STATE_KEY = "devpanel.uiState";

const TERMINAL_TYPOGRAPHY: TerminalTypography = {
  fontFamily: "'JetBrains Mono', 'Fira Code', 'DejaVu Sans Mono', monospace",
  fontSize: 13,
  fontWeight: "normal",
  fontWeightBold: "bold",
  letterSpacing: 0,
  lineHeight: 1.2,
};

const rpc = createRpcClient((envelope) =>
  invoke<void>("sidecar_send", { line: JSON.stringify(envelope) }),
);

const host: HostBridge = {
  pickFolder: async () => {
    const selected = await open({ directory: true, multiple: false });
    return typeof selected === "string" ? selected : null;
  },
  pickWorkspaceFile: async () => {
    const selected = await open({
      multiple: false,
      filters: [{ name: "Workspace do VS Code / Cursor", extensions: ["code-workspace"] }],
    });
    return typeof selected === "string" ? selected : null;
  },
  openUrl: (url) => openUrl(url),
  clipboardWrite: (text) => writeText(text),
  clipboardRead: () => readText().catch(() => ""),
  loadState: () => {
    try {
      return parsePersistedState(JSON.parse(localStorage.getItem(STATE_KEY) ?? "null"));
    } catch {
      return {};
    }
  },
  saveState: (state) => localStorage.setItem(STATE_KEY, JSON.stringify(state)),
  supportsAppearance: true,
  openDevTools: async (inspector) => {
    const url = inspector.devtoolsUrl;
    if (!url) {
      throw new Error(`O inspector na porta ${inspector.port} não informou a URL do DevTools`);
    }
    try {
      await invoke("open_devtools", { url });
    } catch (error) {
      await writeText(url);
      throw new Error(`${String(error)}. URL do DevTools copiada: cole na barra de endereço do Chrome.`);
    }
  },
};

async function bootstrap(): Promise<void> {
  await listen<string>("sidecar-message", (event) => {
    try {
      rpc.receive(JSON.parse(event.payload));
    } catch (error) {
      console.error("Invalid sidecar message", error);
    }
  });
  const root = document.getElementById("app");
  if (!root) {
    throw new Error("Missing #app root");
  }
  await mountDevPanel(root, { transport: rpc, host, terminalTypography: TERMINAL_TYPOGRAPHY });
}

void bootstrap();
