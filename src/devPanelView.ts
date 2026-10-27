import * as vscode from "vscode";
import type { EventEnvelope, PanelBackend, PanelEvent, ResponseEnvelope } from "@devpanel/core";
import { resolveTerminalTypography } from "./terminalTypography";

type IncomingRequest = { id: number; method: string; params: unknown };

function readRequest(message: unknown): IncomingRequest | undefined {
  if (typeof message !== "object" || message === null) {
    return undefined;
  }
  const { kind, id, method, params } = message as Record<string, unknown>;
  if (kind !== "request" || typeof id !== "number" || typeof method !== "string") {
    return undefined;
  }
  return { id, method, params };
}

/** Webview host for the shared panel UI; every request is served by the core PanelBackend. */
export class DevPanelView {
  static current: DevPanelView | undefined;

  private readonly disposables: vscode.Disposable[] = [];

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    private readonly extensionUri: vscode.Uri,
    private readonly backend: PanelBackend,
  ) {
    this.panel.webview.html = this.getHtml();
    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
    this.panel.webview.onDidReceiveMessage(
      (message: unknown) => void this.handleMessage(message),
      null,
      this.disposables,
    );
  }

  static show(context: vscode.ExtensionContext, backend: PanelBackend): DevPanelView {
    if (DevPanelView.current) {
      DevPanelView.current.panel.reveal(vscode.ViewColumn.Beside);
      return DevPanelView.current;
    }

    const panel = vscode.window.createWebviewPanel("devPanel", "DevPanel", vscode.ViewColumn.Beside, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "dist", "ui")],
    });

    DevPanelView.current = new DevPanelView(panel, context.extensionUri, backend);
    return DevPanelView.current;
  }

  postEvent(event: PanelEvent): void {
    const envelope: EventEnvelope = { kind: "event", ...event };
    void this.panel.webview.postMessage(envelope);
  }

  private async handleMessage(message: unknown): Promise<void> {
    const request = readRequest(message);
    if (!request) {
      return;
    }
    let response: ResponseEnvelope;
    try {
      const result = await this.backend.handle(request.method, request.params);
      response = { kind: "response", id: request.id, ok: true, result };
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(`DevPanel: ${text}`);
      response = { kind: "response", id: request.id, ok: false, error: text };
    }
    void this.panel.webview.postMessage(response);
  }

  private dispose(): void {
    DevPanelView.current = undefined;
    this.backend.disposeTerminals();
    while (this.disposables.length) {
      this.disposables.pop()?.dispose();
    }
  }

  private getHtml(): string {
    const nonce = getNonce();
    const webview = this.panel.webview;
    const asset = (name: string) =>
      webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "ui", name));
    const csp = [
      "default-src 'none'",
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}' ${webview.cspSource}`,
      `font-src ${webview.cspSource} data:`,
    ].join("; ");
    const typography = escapeAttribute(JSON.stringify(resolveTerminalTypography()));

    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>DevPanel</title>
  <link rel="stylesheet" href="${asset("webview.css")}" />
</head>
<body>
  <div id="app" data-terminal-typography="${typography}" data-language="${escapeAttribute(vscode.env.language)}"></div>
  <script nonce="${nonce}" src="${asset("webview.js")}"></script>
</body>
</html>`;
  }
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function getNonce(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let nonce = "";
  for (let index = 0; index < 32; index += 1) {
    nonce += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return nonce;
}
