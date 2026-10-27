import type { McpClientId, McpClientInfo, McpInstallStatus, McpOverview } from "@devpanel/core/protocol";
import { closeOnBackdrop, showDialog } from "./dialogs";
import { byId, errorMessage, query } from "./dom";

export type McpModalDeps = {
  overview: () => Promise<McpOverview>;
  install: (client: McpClientId) => Promise<McpClientInfo>;
  uninstall: (client: McpClientId) => Promise<McpClientInfo>;
  copy: (text: string) => Promise<void>;
};

type NoticeTone = "success" | "error" | "info";

const STATUS_LABELS: Record<McpInstallStatus, string> = {
  installed: "Instalado",
  missing: "Não instalado",
  outdated: "Desatualizado",
};

const RELOAD_HINT = "Reinicie o agente (ou recarregue os servidores MCP dele) para aplicar.";

export class McpModal {
  private readonly dialog = byId<HTMLDialogElement>("mcpDialog");
  private readonly notice = byId<HTMLParagraphElement>("mcpNotice");
  private readonly list = byId<HTMLUListElement>("mcpClientList");
  private readonly command = byId<HTMLElement>("mcpCommand");
  private readonly copyButton = byId<HTMLButtonElement>("btnMcpCopy");
  private overview: McpOverview | null = null;

  constructor(private readonly deps: McpModalDeps) {
    query<HTMLButtonElement>(this.dialog, "[data-dialog-close]").addEventListener("click", () => this.close());
    closeOnBackdrop(this.dialog);
    this.copyButton.addEventListener("click", () => void this.copyConfig());
  }

  async open(trigger: HTMLElement | null): Promise<void> {
    this.overview = null;
    this.list.textContent = "";
    this.command.textContent = "";
    this.copyButton.disabled = true;
    this.showNotice("info", "Procurando agentes instalados…");
    showDialog(this.dialog, trigger);
    try {
      this.overview = await this.deps.overview();
      this.command.textContent = [this.overview.command, ...this.overview.args].join(" ");
      this.copyButton.disabled = false;
      this.hideNotice();
      this.renderClients();
    } catch (error) {
      this.showNotice("error", errorMessage(error));
    }
  }

  close(): void {
    this.dialog.close();
  }

  private renderClients(): void {
    this.list.textContent = "";
    const clients = this.overview?.clients ?? [];
    if (!clients.length) {
      const empty = document.createElement("li");
      empty.className = "mcp-empty";
      empty.textContent =
        "Nenhum agente suportado encontrado (Cursor, Claude Code, Claude Desktop). Use \"Copiar configuração JSON\" para outros.";
      this.list.appendChild(empty);
      return;
    }
    for (const client of clients) {
      this.list.appendChild(this.renderClient(client));
    }
  }

  private renderClient(client: McpClientInfo): HTMLLIElement {
    const row = document.createElement("li");
    row.className = "mcp-client";
    row.dataset.status = client.error ? "error" : client.status;

    const info = document.createElement("div");
    info.className = "mcp-client-info";
    const name = document.createElement("div");
    name.className = "mcp-client-name";
    name.textContent = client.label;
    const meta = document.createElement("div");
    meta.className = "mcp-client-path";
    meta.textContent = client.error ?? client.configPath;
    meta.title = meta.textContent;
    info.append(name, meta);

    const badge = document.createElement("span");
    badge.className = "mcp-status";
    badge.textContent = client.error ? "Erro" : STATUS_LABELS[client.status];

    const actions = document.createElement("div");
    actions.className = "mcp-client-actions";
    if (!client.error) {
      if (client.status !== "installed") {
        actions.appendChild(
          this.actionButton(client, client.status === "outdated" ? "Atualizar" : "Instalar", "install"),
        );
      }
      if (client.status !== "missing") {
        actions.appendChild(this.actionButton(client, "Remover", "uninstall"));
      }
    }
    row.append(info, badge, actions);
    return row;
  }

  private actionButton(client: McpClientInfo, label: string, action: "install" | "uninstall"): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = action === "uninstall" ? "button small" : "button small primary";
    button.textContent = label;
    button.setAttribute("aria-label", `${label} servidor MCP no ${client.label}`);
    button.addEventListener("click", () => void this.apply(client, action, button));
    return button;
  }

  private async apply(client: McpClientInfo, action: "install" | "uninstall", button: HTMLButtonElement): Promise<void> {
    const row = button.closest("li");
    row?.querySelectorAll("button").forEach((rowButton) => (rowButton.disabled = true));
    button.textContent = action === "install" ? "Instalando…" : "Removendo…";
    try {
      const updated = await this.deps[action](client.id);
      this.replaceClient(updated);
      const done = action === "install" ? "instalado" : "removido";
      this.showNotice("success", `${client.label}: servidor MCP ${done}. ${RELOAD_HINT}`);
    } catch (error) {
      this.showNotice("error", `${client.label}: ${errorMessage(error)}`);
      this.renderClients();
    }
  }

  private replaceClient(updated: McpClientInfo): void {
    if (!this.overview) return;
    this.overview = {
      ...this.overview,
      clients: this.overview.clients.map((client) => (client.id === updated.id ? updated : client)),
    };
    this.renderClients();
  }

  private async copyConfig(): Promise<void> {
    if (!this.overview) return;
    const { serverName, command, args } = this.overview;
    const config = { mcpServers: { [serverName]: { command, args } } };
    try {
      await this.deps.copy(JSON.stringify(config, null, 2));
      this.showNotice("success", "Configuração copiada. Cole no arquivo de MCP do seu agente.");
    } catch (error) {
      this.showNotice("error", errorMessage(error));
    }
  }

  private showNotice(tone: NoticeTone, message: string): void {
    this.notice.dataset.tone = tone;
    this.notice.textContent = message;
    this.notice.hidden = false;
  }

  private hideNotice(): void {
    this.notice.hidden = true;
  }
}
