import * as vscode from "vscode";
import { readEnvFile, writeEnvFile } from "./envFile";
import type { GithubActionsSnapshot } from "./githubActions";
import type { LogLine, ProcessManager } from "./processManager";
import { resolveEnvFilePath, resolveServiceCwd } from "./serviceDiscovery";
import type {
  DebugBrowser,
  DebugOptions,
  NextDebugTarget,
  ServiceConfig,
  ServiceRuntimeState,
} from "./types";

type PanelMessage =
  | { type: "ready" }
  | { type: "start"; serviceId: string }
  | { type: "stop"; serviceId: string }
  | { type: "restart"; serviceId: string }
  | {
      type: "debug";
      serviceId: string;
      nextTarget?: NextDebugTarget;
      browser?: DebugBrowser;
    }
  | { type: "clearLogs"; serviceId: string }
  | { type: "saveEnv"; serviceId: string; content: string }
  | { type: "hideService"; serviceId: string }
  | { type: "unhideService"; cwd: string }
  | { type: "removeManualService"; serviceId: string }
  | { type: "addService" }
  | { type: "refreshGithub"; serviceId: string }
  | { type: "loadGithubJobLogs"; serviceId: string; runId: number; jobId: number }
  | { type: "openUrl"; url: string };

export type PanelActions = {
  start: (serviceId: string) => Promise<void>;
  stop: (serviceId: string) => Promise<void>;
  restart: (serviceId: string) => Promise<void>;
  debug: (serviceId: string, options?: DebugOptions) => Promise<void>;
  listServices: () => ServiceConfig[];
  listHiddenServices: () => Array<{ cwd: string; name: string }>;
  getState: (serviceId: string) => ServiceRuntimeState;
  hideService: (serviceId: string) => Promise<void>;
  unhideService: (cwd: string) => Promise<void>;
  removeManualService: (serviceId: string) => Promise<void>;
  addServiceFromFolder: () => Promise<void>;
  getGithubSnapshot: (serviceId: string) => GithubActionsSnapshot | undefined;
  refreshGithub: (serviceId: string) => Promise<GithubActionsSnapshot>;
  loadGithubJobLogs: (serviceId: string, runId: number, jobId: number) => Promise<string>;
};

type ServiceSnapshot = {
  id: string;
  name: string;
  cwd: string;
  commandLabel: string;
  state: ServiceRuntimeState;
  envFile: string | null;
  envContent: string;
  logs: LogLine[];
  kind: ServiceConfig["kind"];
  appUrl: string | null;
  source: ServiceConfig["source"];
  github?: GithubActionsSnapshot;
};

export class DevPanelView {
  static current: DevPanelView | undefined;

  private readonly panel: vscode.WebviewPanel;
  private disposables: vscode.Disposable[] = [];

  private constructor(
    panel: vscode.WebviewPanel,
    private readonly processManager: ProcessManager,
    private readonly actions: PanelActions,
  ) {
    this.panel = panel;
    this.panel.webview.html = this.getHtml();
    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);

    this.panel.webview.onDidReceiveMessage(
      (message: PanelMessage) => {
        void this.handleMessage(message);
      },
      null,
      this.disposables,
    );

    const onLog = (serviceId: string, line: LogLine) => {
      void this.panel.webview.postMessage({ type: "log", serviceId, line });
    };
    const onStateChanged = (serviceId: string, state: ServiceRuntimeState) => {
      void this.panel.webview.postMessage({ type: "state", serviceId, state });
    };
    const onLogsCleared = (serviceId: string) => {
      void this.panel.webview.postMessage({ type: "logsCleared", serviceId });
    };

    this.processManager.on("log", onLog);
    this.processManager.on("stateChanged", onStateChanged);
    this.processManager.on("logsCleared", onLogsCleared);

    this.disposables.push(
      new vscode.Disposable(() => {
        this.processManager.off("log", onLog);
        this.processManager.off("stateChanged", onStateChanged);
        this.processManager.off("logsCleared", onLogsCleared);
      }),
    );
  }

  static show(
    context: vscode.ExtensionContext,
    processManager: ProcessManager,
    actions: PanelActions,
  ): DevPanelView {
    if (DevPanelView.current) {
      DevPanelView.current.reveal();
      return DevPanelView.current;
    }

    const panel = vscode.window.createWebviewPanel(
      "devPanel",
      "DevPanel",
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "media")],
      },
    );

    DevPanelView.current = new DevPanelView(panel, processManager, actions);
    return DevPanelView.current;
  }

  reveal(): void {
    this.panel.reveal(vscode.ViewColumn.Beside);
    void this.postSnapshot();
  }

  refresh(): void {
    void this.postSnapshot();
  }

  private async handleMessage(message: PanelMessage): Promise<void> {
    try {
      switch (message.type) {
        case "ready":
          await this.postSnapshot();
          break;
        case "start":
          await this.actions.start(message.serviceId);
          break;
        case "stop":
          await this.actions.stop(message.serviceId);
          break;
        case "restart":
          await this.actions.restart(message.serviceId);
          break;
        case "debug":
          await this.actions.debug(message.serviceId, {
            nextTarget: message.nextTarget,
            browser: message.browser,
          });
          break;
        case "clearLogs":
          this.processManager.clearLogs(message.serviceId);
          break;
        case "saveEnv":
          await this.saveEnv(message.serviceId, message.content);
          break;
        case "hideService":
          await this.actions.hideService(message.serviceId);
          break;
        case "unhideService":
          await this.actions.unhideService(message.cwd);
          break;
        case "removeManualService":
          await this.actions.removeManualService(message.serviceId);
          break;
        case "addService":
          await this.actions.addServiceFromFolder();
          break;
        case "refreshGithub": {
          await this.panel.webview.postMessage({
            type: "github",
            serviceId: message.serviceId,
            github: { available: true, loading: true, jobs: [] },
          });
          const github = await this.actions.refreshGithub(message.serviceId);
          await this.panel.webview.postMessage({
            type: "github",
            serviceId: message.serviceId,
            github,
          });
          break;
        }
        case "loadGithubJobLogs": {
          const logs = await this.actions.loadGithubJobLogs(
            message.serviceId,
            message.runId,
            message.jobId,
          );
          await this.panel.webview.postMessage({
            type: "githubJobLogs",
            serviceId: message.serviceId,
            jobId: message.jobId,
            logs,
          });
          break;
        }
        case "openUrl":
          await vscode.env.openExternal(vscode.Uri.parse(message.url));
          break;
      }
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(`DevPanel: ${text}`);
      void this.panel.webview.postMessage({
        type: "error",
        serviceId: "serviceId" in message ? message.serviceId : undefined,
        message: text,
      });
    }
  }

  private async saveEnv(serviceId: string, content: string): Promise<void> {
    const service = this.actions.listServices().find((item) => item.id === serviceId);
    if (!service?.envFile) {
      throw new Error("Selected service has no env file path");
    }
    const cwd = resolveServiceCwd(service);
    const envPath = resolveEnvFilePath(cwd, service.envFile);
    await writeEnvFile(envPath, content);
    void vscode.window.showInformationMessage(`Saved ${service.envFile} (${service.name})`);
  }

  private async buildSnapshots(): Promise<ServiceSnapshot[]> {
    const services = this.actions.listServices();
    const snapshots: ServiceSnapshot[] = [];

    for (const service of services) {
      let envContent = "";
      if (service.envFile) {
        envContent = await readEnvFile(
          resolveEnvFilePath(resolveServiceCwd(service), service.envFile),
        );
      }
      snapshots.push({
        id: service.id,
        name: service.name,
        cwd: service.cwd,
        commandLabel: `${service.command} ${(service.args ?? []).join(" ")}`.trim(),
        state: this.actions.getState(service.id),
        envFile: service.envFile ?? null,
        envContent,
        logs: this.processManager.getLogs(service.id),
        kind: service.kind,
        appUrl: service.appUrl ?? null,
        source: service.source,
        github: this.actions.getGithubSnapshot(service.id),
      });
    }

    return snapshots;
  }

  private async postSnapshot(): Promise<void> {
    const services = await this.buildSnapshots();
    await this.panel.webview.postMessage({
      type: "snapshot",
      services,
      hidden: this.actions.listHiddenServices(),
    });
    for (const service of services) {
      if (!this.actions.getGithubSnapshot(service.id)) {
        void this.refreshGithubQuiet(service.id);
      }
    }
  }

  private async refreshGithubQuiet(serviceId: string): Promise<void> {
    try {
      const github = await this.actions.refreshGithub(serviceId);
      await this.panel.webview.postMessage({ type: "github", serviceId, github });
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      await this.panel.webview.postMessage({
        type: "github",
        serviceId,
        github: { available: false, jobs: [], error: text },
      });
    }
  }

  private dispose(): void {
    DevPanelView.current = undefined;
    while (this.disposables.length) {
      this.disposables.pop()?.dispose();
    }
  }

  private getHtml(): string {
    const nonce = getNonce();
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>DevPanel</title>
  <style>
    :root {
      color-scheme: light dark;
      --gap: 12px;
      --border: color-mix(in srgb, var(--vscode-foreground) 18%, transparent);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: var(--gap);
      font-family: var(--vscode-font-family);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
    }
    h1 {
      font-size: 1.1rem;
      margin: 0;
      font-weight: 600;
    }
    .topbar {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: flex-end;
      gap: 12px;
      margin-bottom: var(--gap);
    }
    .topbar-copy {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
    }
    .subtitle {
      opacity: 0.7;
      font-size: 0.9rem;
    }
    .layout-control {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 0.85rem;
    }
    .layout-control select {
      font: inherit;
      min-width: 12rem;
      padding: 6px 8px;
      color: var(--vscode-dropdown-foreground);
      background: var(--vscode-dropdown-background);
      border: 1px solid var(--border);
      border-radius: 4px;
    }
    #error {
      color: var(--vscode-errorForeground);
      margin-bottom: var(--gap);
      min-height: 1.2em;
    }
    #services {
      display: grid;
      gap: 16px;
      align-items: stretch;
    }
    #services[data-layout="auto"] {
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 28rem), 1fr));
    }
    @media (min-width: 56rem) {
      #services[data-layout="auto"] {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    #services[data-layout="1"] {
      grid-template-columns: minmax(0, 1fr);
    }
    #services[data-layout="2"] {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    #services[data-layout="3"] {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    #services[data-layout="4"] {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
    .service {
      border: 1px solid var(--border);
      border-radius: 8px;
      display: flex;
      flex-direction: column;
      min-height: 40rem;
      height: 40rem;
      overflow: hidden;
      background: color-mix(in srgb, var(--vscode-editor-background) 92%, var(--vscode-foreground));
    }
    .service-header {
      padding: 10px 12px;
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .service-title-row {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      align-items: baseline;
    }
    .title-status {
      display: flex;
      gap: 8px;
      align-items: center;
      flex-shrink: 0;
    }
    .service-title {
      font-weight: 600;
      font-size: 1.15rem;
      line-height: 1.3;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .status {
      font-size: 0.85rem;
      opacity: 0.85;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    .status[data-status="running"] { color: var(--vscode-testing-iconPassed, #3fb950); }
    .status[data-status="debugging"] { color: var(--vscode-debugIcon-startForeground, #3794ff); }
    .meta {
      font-size: 0.8rem;
      opacity: 0.65;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .debug-options {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: flex-end;
    }
    .debug-options[hidden] {
      display: none !important;
    }
    .debug-field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 0.8rem;
      opacity: 0.95;
    }
    .debug-field select {
      font: inherit;
      min-width: 9.5rem;
      padding: 5px 8px;
      color: var(--vscode-dropdown-foreground);
      background: var(--vscode-dropdown-background);
      border: 1px solid var(--border);
      border-radius: 4px;
    }
    .browser-field[hidden] {
      display: none !important;
    }
    button {
      font: inherit;
      padding: 5px 9px;
      cursor: pointer;
      border-radius: 4px;
      border: 1px solid transparent;
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
    }
    button.secondary {
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }
    button:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .body {
      display: flex;
      flex-direction: column;
      min-height: 0;
      flex: 1;
    }
    .section {
      display: flex;
      flex-direction: column;
      min-height: 0;
      border-top: 1px solid var(--border);
      flex: 1;
    }
    .section.logs-section {
      min-height: 14rem;
    }
    .section-header {
      padding: 6px 10px;
      font-size: 0.8rem;
      font-weight: 600;
      opacity: 0.8;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-shrink: 0;
    }
    .logs {
      margin: 0;
      padding: 8px 10px;
      overflow: auto;
      flex: 1;
      min-height: 14rem;
      white-space: pre;
      overflow-wrap: normal;
      word-break: normal;
      font-family: var(--vscode-editor-font-family);
      font-size: calc(var(--vscode-editor-font-size) - 1px);
      line-height: 1.35;
      background: color-mix(in srgb, var(--vscode-editor-background) 88%, black);
    }
    .logs > div {
      white-space: pre;
    }
    .log-stderr { color: var(--vscode-errorForeground); }
    .log-system { opacity: 0.6; font-style: italic; }
    .env-modal-dialog {
      width: min(48rem, 100%);
      height: min(36rem, 100%);
    }
    .env-modal-body {
      display: flex;
      flex-direction: column;
      min-height: 0;
      flex: 1;
    }
    .env-modal-editor {
      flex: 1;
      width: 100%;
      min-height: 0;
      border: 0;
      resize: none;
      padding: 12px 14px;
      white-space: pre;
      overflow-wrap: normal;
      overflow: auto;
      font-family: var(--vscode-editor-font-family);
      font-size: var(--vscode-editor-font-size);
      color: var(--vscode-input-foreground);
      background: color-mix(in srgb, var(--vscode-editor-background) 88%, black);
    }
    .env-modal-footer {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      padding: 12px 16px;
      border-top: 1px solid var(--border);
      flex-shrink: 0;
    }
    .empty {
      opacity: 0.7;
      padding: 24px 8px;
      text-align: center;
    }
    .topbar-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: flex-end;
    }
    .edit-toolbar {
      display: none;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      margin-bottom: var(--gap);
      padding: 8px 10px;
      border: 1px dashed var(--border);
      border-radius: 6px;
    }
    body[data-edit-mode="true"] .edit-toolbar {
      display: flex;
    }
    body[data-edit-mode="true"] .run-actions {
      display: none !important;
    }
    body[data-edit-mode="true"] .debug-options {
      display: none !important;
    }
    .edit-actions {
      display: none;
      flex-wrap: wrap;
      gap: 6px;
    }
    body[data-edit-mode="true"] .edit-actions {
      display: flex;
    }
    .source-badge {
      font-size: 0.72rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      opacity: 0.65;
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 1px 7px;
    }
    .gh-badge {
      font-size: 0.72rem;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      border-radius: 999px;
      padding: 2px 8px;
      border: 1px solid var(--border);
      white-space: nowrap;
      cursor: pointer;
      background: transparent;
      color: inherit;
    }
    .gh-badge[data-gh="success"] { color: var(--vscode-testing-iconPassed, #3fb950); }
    .gh-badge[data-gh="failure"],
    .gh-badge[data-gh="cancelled"],
    .gh-badge[data-gh="timed_out"] { color: var(--vscode-errorForeground); }
    .gh-badge[data-gh="in_progress"],
    .gh-badge[data-gh="queued"],
    .gh-badge[data-gh="pending"] { color: var(--vscode-debugIcon-startForeground, #3794ff); }
    .gh-modal[hidden] { display: none !important; }
    .gh-modal {
      position: fixed;
      inset: 0;
      z-index: 30;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .gh-modal-backdrop {
      position: absolute;
      inset: 0;
      background: color-mix(in srgb, black 55%, transparent);
    }
    .gh-modal-dialog {
      position: relative;
      z-index: 1;
      width: min(72rem, 100%);
      height: min(44rem, 100%);
      display: flex;
      flex-direction: column;
      border: 1px solid var(--border);
      border-radius: 10px;
      overflow: hidden;
      background: var(--vscode-editor-background);
      box-shadow: 0 16px 48px color-mix(in srgb, black 45%, transparent);
    }
    .gh-modal-header {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      align-items: flex-start;
      padding: 14px 16px;
      border-bottom: 1px solid var(--border);
    }
    .gh-modal-title {
      font-size: 1.05rem;
      font-weight: 600;
    }
    .gh-modal-sub {
      margin-top: 4px;
      font-size: 0.82rem;
      opacity: 0.7;
    }
    .gh-modal-actions {
      display: flex;
      gap: 8px;
      flex-shrink: 0;
    }
    .gh-modal-body {
      display: grid;
      grid-template-columns: 16rem minmax(0, 1fr);
      min-height: 0;
      flex: 1;
    }
    .gh-job-list {
      border-right: 1px solid var(--border);
      overflow: auto;
      padding: 8px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .gh-job-item {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      align-items: center;
      width: 100%;
      text-align: left;
      padding: 8px 10px;
      border-radius: 6px;
      background: transparent;
      color: inherit;
      border: 1px solid transparent;
    }
    .gh-job-item[data-active="true"] {
      border-color: var(--border);
      background: color-mix(in srgb, var(--vscode-foreground) 8%, transparent);
    }
    .gh-job-status {
      font-size: 0.72rem;
      text-transform: uppercase;
      opacity: 0.8;
      flex-shrink: 0;
    }
    .gh-modal-logs {
      margin: 0;
      padding: 12px 14px;
      overflow: auto;
      white-space: pre;
      font-family: var(--vscode-editor-font-family);
      font-size: calc(var(--vscode-editor-font-size) - 1px);
      line-height: 1.4;
      background: color-mix(in srgb, var(--vscode-editor-background) 88%, black);
    }
    .hidden-list {
      display: none;
      flex-direction: column;
      gap: 8px;
      margin-top: var(--gap);
      margin-bottom: var(--gap);
    }
    body[data-edit-mode="true"] .hidden-list {
      display: flex;
    }
    .hidden-item {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      align-items: center;
      padding: 8px 10px;
      border: 1px solid var(--border);
      border-radius: 6px;
    }
    .hidden-item .meta {
      opacity: 0.7;
      font-size: 0.8rem;
    }
  </style>
</head>
<body data-edit-mode="false">
  <div class="topbar">
    <div class="topbar-copy">
      <h1>DevPanel</h1>
      <div class="subtitle">Todos os serviços Node detectados — rode e debugue em paralelo</div>
    </div>
    <div class="topbar-actions">
      <label class="layout-control">
        Layout
        <select id="layoutSelect" aria-label="Layout do grid">
          <option value="auto">Automático</option>
          <option value="1">1 por linha</option>
          <option value="2">2 por linha</option>
          <option value="3">3 por linha</option>
          <option value="4">4 por linha</option>
        </select>
      </label>
      <button id="btnEditMode" class="secondary" type="button">Editar serviços</button>
    </div>
  </div>
  <div class="edit-toolbar">
    <button id="btnAddService" type="button">Adicionar pasta…</button>
    <span class="subtitle">Esconda detectados, remova manuais ou adicione pastas de fora</span>
  </div>
  <div id="error"></div>
  <div id="hiddenList" class="hidden-list"></div>
  <div id="services" data-layout="auto"></div>
  <div id="ghModal" class="gh-modal" hidden>
    <div class="gh-modal-backdrop" data-close-modal></div>
    <div class="gh-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="ghModalTitle">
      <div class="gh-modal-header">
        <div>
          <div id="ghModalTitle" class="gh-modal-title">GitHub Actions</div>
          <div id="ghModalSub" class="gh-modal-sub"></div>
        </div>
        <div class="gh-modal-actions">
          <button id="ghModalRefresh" class="secondary" type="button">Atualizar</button>
          <button id="ghModalOpen" class="secondary" type="button" hidden>Abrir no GitHub</button>
          <button id="ghModalClose" class="secondary" type="button">Fechar</button>
        </div>
      </div>
      <div class="gh-modal-body">
        <div id="ghJobList" class="gh-job-list"></div>
        <pre id="ghModalLogs" class="gh-modal-logs">Selecione um job para ver os logs</pre>
      </div>
    </div>
  </div>
  <div id="envModal" class="gh-modal" hidden>
    <div class="gh-modal-backdrop" data-close-env-modal></div>
    <div class="gh-modal-dialog env-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="envModalTitle">
      <div class="gh-modal-header">
        <div>
          <div id="envModalTitle" class="gh-modal-title">Editar env</div>
          <div id="envModalSub" class="gh-modal-sub"></div>
        </div>
      </div>
      <div class="env-modal-body">
        <textarea id="envModalEditor" class="env-modal-editor" spellcheck="false" wrap="off"></textarea>
        <div class="env-modal-footer">
          <button id="envModalCancel" class="secondary" type="button">Cancelar</button>
          <button id="envModalSave" type="button">Salvar</button>
        </div>
      </div>
    </div>
  </div>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const servicesEl = document.getElementById('services');
    const hiddenListEl = document.getElementById('hiddenList');
    const errorEl = document.getElementById('error');
    const layoutSelect = document.getElementById('layoutSelect');
    const editModeBtn = document.getElementById('btnEditMode');
    const cards = new Map();
    const savedState = vscode.getState() || {};
    let editMode = Boolean(savedState.editMode);

    function setEditMode(enabled) {
      editMode = Boolean(enabled);
      document.body.dataset.editMode = editMode ? 'true' : 'false';
      editModeBtn.textContent = editMode ? 'Concluir edição' : 'Editar serviços';
      vscode.setState({ ...savedState, layout: savedState.layout || 'auto', editMode });
      savedState.editMode = editMode;
    }

    function applyLayout(layout) {
      const value = ['auto', '1', '2', '3', '4'].includes(layout) ? layout : 'auto';
      servicesEl.dataset.layout = value;
      layoutSelect.value = value;
      vscode.setState({ ...savedState, layout: value, editMode });
      savedState.layout = value;
    }

    applyLayout(savedState.layout || 'auto');
    setEditMode(editMode);
    layoutSelect.addEventListener('change', () => {
      applyLayout(layoutSelect.value);
    });
    editModeBtn.addEventListener('click', () => {
      setEditMode(!editMode);
    });
    document.getElementById('btnAddService').addEventListener('click', () => {
      vscode.postMessage({ type: 'addService' });
    });

    const ghModal = document.getElementById('ghModal');
    const ghModalTitle = document.getElementById('ghModalTitle');
    const ghModalSub = document.getElementById('ghModalSub');
    const ghJobList = document.getElementById('ghJobList');
    const ghModalLogs = document.getElementById('ghModalLogs');
    const ghModalOpen = document.getElementById('ghModalOpen');
    const githubByService = new Map();
    let openGithubServiceId = null;
    let selectedJobId = null;

    function githubLabel(github) {
      if (!github || github.loading) return { text: 'GH …', key: 'unknown' };
      if (github.error && !github.run) return { text: 'GH', key: 'unknown' };
      if (!github.run) return { text: 'GH', key: 'unknown' };
      const key = github.run.conclusion || github.run.status || 'unknown';
      const text =
        key === 'success' ? 'OK' :
        key === 'failure' ? 'FAIL' :
        key === 'in_progress' ? 'RUN' :
        key === 'queued' ? 'WAIT' :
        String(key).slice(0, 8);
      return { text: 'GH ' + text, key };
    }

    function applyGithub(card, github) {
      const serviceId = card.dataset.serviceId;
      const previous = githubByService.get(serviceId);
      const next = github && github.loading && previous?.run
        ? { ...previous, loading: true }
        : github;
      githubByService.set(serviceId, next);
      const badge = card.querySelector('.gh-badge');
      const label = githubLabel(next && next.loading && previous?.run ? previous : next);
      badge.textContent = label.text;
      badge.dataset.gh = label.key;
      if (openGithubServiceId === serviceId && !(github && github.loading && previous?.run)) {
        renderGithubModal(serviceId);
      }
    }

    function closeGithubModal() {
      openGithubServiceId = null;
      selectedJobId = null;
      ghModal.hidden = true;
    }

    function openGithubModal(serviceId) {
      openGithubServiceId = serviceId;
      selectedJobId = null;
      ghModal.hidden = false;
      const github = githubByService.get(serviceId);
      if (!github || (!github.run && !github.loading)) {
        vscode.postMessage({ type: 'refreshGithub', serviceId });
      }
      renderGithubModal(serviceId);
    }

    function renderGithubModal(serviceId) {
      const github = githubByService.get(serviceId);
      const card = cards.get(serviceId);
      const serviceName = card ? card.querySelector('.service-title').textContent : serviceId;
      if (!github || github.loading) {
        ghModalTitle.textContent = serviceName + ' · Actions';
        ghModalSub.textContent = 'Carregando…';
        ghJobList.textContent = '';
        ghModalLogs.textContent = 'Carregando run…';
        ghModalOpen.hidden = true;
        return;
      }
      if (github.error && !github.run) {
        ghModalTitle.textContent = serviceName + ' · Actions';
        ghModalSub.textContent = github.error;
        ghJobList.textContent = '';
        ghModalLogs.textContent = github.error;
        ghModalOpen.hidden = true;
        return;
      }
      if (!github.run) {
        ghModalTitle.textContent = serviceName + ' · Actions';
        ghModalSub.textContent = [github.repo, github.branch].filter(Boolean).join(' · ') || '—';
        ghJobList.textContent = '';
        ghModalLogs.textContent = github.error || 'Nenhum workflow nesta branch';
        ghModalOpen.hidden = true;
        return;
      }
      ghModalTitle.textContent = github.run.name;
      ghModalSub.textContent = [
        github.repo,
        github.branch,
        github.run.event,
        github.run.conclusion || github.run.status,
      ].filter(Boolean).join(' · ');
      ghModalOpen.hidden = !github.run.url;
      ghModalOpen.dataset.url = github.run.url || '';
      ghJobList.textContent = '';
      const jobs = github.jobs || [];
      if (!selectedJobId && jobs[0]) {
        selectedJobId = jobs[0].id;
        vscode.postMessage({
          type: 'loadGithubJobLogs',
          serviceId,
          runId: github.run.id,
          jobId: selectedJobId,
        });
        ghModalLogs.textContent = 'Carregando logs…';
      }
      for (const job of jobs) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'gh-job-item';
        button.dataset.active = job.id === selectedJobId ? 'true' : 'false';
        const name = document.createElement('span');
        name.textContent = job.name;
        const status = document.createElement('span');
        status.className = 'gh-job-status';
        status.textContent = job.conclusion || job.status;
        button.appendChild(name);
        button.appendChild(status);
        button.addEventListener('click', () => {
          selectedJobId = job.id;
          ghModalLogs.textContent = 'Carregando logs…';
          renderGithubModal(serviceId);
          vscode.postMessage({
            type: 'loadGithubJobLogs',
            serviceId,
            runId: github.run.id,
            jobId: job.id,
          });
        });
        ghJobList.appendChild(button);
      }
      if (!jobs.length) {
        ghModalLogs.textContent = 'Este run ainda não tem jobs.';
      }
    }

    document.getElementById('ghModalClose').addEventListener('click', closeGithubModal);
    document.querySelector('[data-close-modal]').addEventListener('click', closeGithubModal);
    document.getElementById('ghModalRefresh').addEventListener('click', () => {
      if (!openGithubServiceId) return;
      vscode.postMessage({ type: 'refreshGithub', serviceId: openGithubServiceId });
    });
    ghModalOpen.addEventListener('click', () => {
      const url = ghModalOpen.dataset.url;
      if (url) vscode.postMessage({ type: 'openUrl', url });
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (!envModal.hidden) {
        closeEnvModal();
        return;
      }
      if (!ghModal.hidden) {
        closeGithubModal();
      }
    });

    const envModal = document.getElementById('envModal');
    const envModalTitle = document.getElementById('envModalTitle');
    const envModalSub = document.getElementById('envModalSub');
    const envModalEditor = document.getElementById('envModalEditor');
    const envModalSave = document.getElementById('envModalSave');
    const envByService = new Map();
    let openEnvServiceId = null;

    function closeEnvModal() {
      openEnvServiceId = null;
      envModal.hidden = true;
    }

    function openEnvModal(serviceId) {
      const env = envByService.get(serviceId);
      if (!env || !env.envFile) {
        return;
      }
      openEnvServiceId = serviceId;
      envModalTitle.textContent = 'Editar env · ' + env.name;
      envModalSub.textContent = env.envFile;
      envModalEditor.value = env.content || '';
      envModal.hidden = false;
      envModalEditor.focus();
    }

    function saveOpenEnv() {
      if (!openEnvServiceId) return;
      const env = envByService.get(openEnvServiceId);
      if (!env || !env.envFile) return;
      const content = envModalEditor.value;
      env.content = content;
      vscode.postMessage({ type: 'saveEnv', serviceId: openEnvServiceId, content });
    }

    document.getElementById('envModalCancel').addEventListener('click', closeEnvModal);
    document.querySelector('[data-close-env-modal]').addEventListener('click', closeEnvModal);
    envModalSave.addEventListener('click', saveOpenEnv);
    envModalEditor.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveOpenEnv();
      }
    });

    function setActions(card, state) {
      const stopped = !state || state.status === 'stopped';
      card.querySelector('[data-action="start"]').disabled = !stopped;
      card.querySelector('[data-action="debug"]').disabled = !stopped;
      card.querySelector('[data-action="stop"]').disabled = stopped;
      card.querySelector('[data-action="restart"]').disabled = stopped;
      const statusEl = card.querySelector('.status');
      statusEl.textContent = state.status;
      statusEl.dataset.status = state.status;
    }

    function renderLogs(logsEl, lines) {
      logsEl.textContent = '';
      for (const line of lines) {
        appendLog(logsEl, line);
      }
    }

    function appendLog(logsEl, line) {
      const row = document.createElement('div');
      row.className = 'log-' + line.stream;
      row.textContent = line.text;
      logsEl.appendChild(row);
      logsEl.scrollTop = logsEl.scrollHeight;
    }

    function renderHidden(hidden) {
      hiddenListEl.textContent = '';
      if (!hidden || !hidden.length) {
        return;
      }
      const title = document.createElement('div');
      title.className = 'subtitle';
      title.textContent = 'Serviços ocultos';
      hiddenListEl.appendChild(title);
      for (const item of hidden) {
        const row = document.createElement('div');
        row.className = 'hidden-item';
        row.innerHTML = '<div><div class="service-title"></div><div class="meta"></div></div>';
        row.querySelector('.service-title').textContent = item.name;
        row.querySelector('.meta').textContent = item.cwd;
        const btn = document.createElement('button');
        btn.className = 'secondary';
        btn.textContent = 'Mostrar';
        btn.addEventListener('click', () => {
          vscode.postMessage({ type: 'unhideService', cwd: item.cwd });
        });
        row.appendChild(btn);
        hiddenListEl.appendChild(row);
      }
    }

    function createCard(service) {
      const card = document.createElement('article');
      card.className = 'service';
      card.dataset.serviceId = service.id;
      card.innerHTML = \`
        <div class="service-header">
          <div class="service-title-row">
            <div class="service-title"></div>
            <div class="title-status">
              <button type="button" class="gh-badge" data-action="openGithubModal" data-gh="unknown">GH …</button>
              <div class="status"></div>
            </div>
          </div>
          <div class="meta command"></div>
          <div class="meta cwd"></div>
          <div class="meta"><span class="source-badge"></span></div>
          <div class="debug-options" hidden>
            <label class="debug-field">
              Debug Next
              <select data-next-target>
                <option value="server">Server-side</option>
                <option value="client">Client-side</option>
                <option value="full">Full stack</option>
              </select>
            </label>
            <label class="debug-field browser-field" hidden>
              Browser
              <select data-browser>
                <option value="chrome" selected>Chrome</option>
                <option value="msedge">Edge</option>
              </select>
            </label>
          </div>
          <div class="actions run-actions">
            <button data-action="start">Start</button>
            <button data-action="debug">Debug</button>
            <button data-action="restart" class="secondary">Restart</button>
            <button data-action="stop" class="secondary">Stop</button>
            <button data-action="clear" class="secondary">Clear logs</button>
            <button data-action="editEnv" class="secondary">Editar env</button>
          </div>
          <div class="actions edit-actions">
            <button data-action="hide" class="secondary">Esconder</button>
            <button data-action="removeManual" class="secondary">Remover</button>
          </div>
        </div>
        <div class="body">
          <section class="section logs-section">
            <div class="section-header"><span>Logs</span></div>
            <pre class="logs"></pre>
          </section>
        </div>
      \`;

      card.querySelector('.service-title').textContent = service.name;
      card.querySelector('.command').textContent = service.commandLabel;
      card.querySelector('.cwd').textContent = service.cwd;
      card.querySelector('.source-badge').textContent = service.source === 'manual' ? 'manual' : 'detectado';
      envByService.set(service.id, {
        content: openEnvServiceId === service.id
          ? (envByService.get(service.id)?.content ?? service.envContent ?? "")
          : (service.envContent || ""),
        envFile: service.envFile || null,
        name: service.name,
      });
      card.querySelector('[data-action="editEnv"]').disabled = !service.envFile;

      const hideBtn = card.querySelector('[data-action="hide"]');
      const removeBtn = card.querySelector('[data-action="removeManual"]');
      if (service.source === 'manual') {
        hideBtn.hidden = true;
        removeBtn.hidden = false;
      } else {
        hideBtn.hidden = false;
        removeBtn.hidden = true;
      }

      const debugOptions = card.querySelector('.debug-options');
      const nextTargetSelect = card.querySelector('[data-next-target]');
      const browserField = card.querySelector('.browser-field');
      const browserSelect = card.querySelector('[data-browser]');

      if (service.kind === 'next') {
        debugOptions.hidden = false;
        const syncBrowserVisibility = () => {
          const needsBrowser = nextTargetSelect.value === 'client' || nextTargetSelect.value === 'full';
          browserField.hidden = !needsBrowser;
        };
        nextTargetSelect.addEventListener('change', syncBrowserVisibility);
        syncBrowserVisibility();
      }

      renderLogs(card.querySelector('.logs'), service.logs || []);
      setActions(card, service.state);
      applyGithub(card, service.github);

      card.addEventListener('click', (event) => {
        const button = event.target.closest('button[data-action]');
        if (!button) return;
        const action = button.dataset.action;
        const serviceId = service.id;
        if (action === 'editEnv') {
          openEnvModal(serviceId);
          return;
        }
        if (action === 'clear') {
          vscode.postMessage({ type: 'clearLogs', serviceId });
          return;
        }
        if (action === 'hide') {
          vscode.postMessage({ type: 'hideService', serviceId });
          return;
        }
        if (action === 'removeManual') {
          vscode.postMessage({ type: 'removeManualService', serviceId });
          return;
        }
        if (action === 'openGithubModal') {
          openGithubModal(serviceId);
          return;
        }
        if (action === 'debug') {
          const payload = { type: 'debug', serviceId };
          if (service.kind === 'next') {
            payload.nextTarget = nextTargetSelect.value;
            payload.browser = browserSelect.value || 'chrome';
          }
          vscode.postMessage(payload);
          return;
        }
        vscode.postMessage({ type: action, serviceId });
      });

      return card;
    }

    function renderSnapshot(services, hidden) {
      servicesEl.textContent = '';
      cards.clear();
      renderHidden(hidden || []);
      if (!services.length) {
        const empty = document.createElement('div');
        empty.className = 'empty';
        empty.textContent = editMode
          ? 'Nenhum serviço visível. Adicione uma pasta ou mostre um serviço oculto.'
          : 'Nenhum serviço Node encontrado (pasta com package.json + script).';
        servicesEl.appendChild(empty);
        return;
      }
      for (const service of services) {
        const card = createCard(service);
        cards.set(service.id, card);
        servicesEl.appendChild(card);
      }
    }

    window.addEventListener('message', (event) => {
      const message = event.data;
      if (message.type === 'snapshot') {
        errorEl.textContent = '';
        renderSnapshot(message.services, message.hidden);
      }
      if (message.type === 'log') {
        const card = cards.get(message.serviceId);
        if (card) appendLog(card.querySelector('.logs'), message.line);
      }
      if (message.type === 'logsCleared') {
        const card = cards.get(message.serviceId);
        if (card) card.querySelector('.logs').textContent = '';
      }
      if (message.type === 'state') {
        const card = cards.get(message.serviceId);
        if (card) setActions(card, message.state);
      }
      if (message.type === 'github') {
        const card = cards.get(message.serviceId);
        if (card) applyGithub(card, message.github);
      }
      if (message.type === 'githubJobLogs') {
        if (openGithubServiceId === message.serviceId) {
          ghModalLogs.textContent = message.logs || '(sem logs)';
        }
      }
      if (message.type === 'error') {
        errorEl.textContent = message.message;
      }
    });

    vscode.postMessage({ type: 'ready' });
    setInterval(() => {
      for (const card of cards.values()) {
        const key = card.querySelector('.gh-badge')?.dataset.gh;
        if (key === 'in_progress' || key === 'queued' || key === 'pending') {
          vscode.postMessage({ type: 'refreshGithub', serviceId: card.dataset.serviceId });
        }
      }
    }, 20000);
  </script>
</body>
</html>`;
  }
}

function getNonce(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let nonce = "";
  for (let index = 0; index < 32; index += 1) {
    nonce += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return nonce;
}
