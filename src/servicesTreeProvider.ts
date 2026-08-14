import * as vscode from "vscode";
import type { ServiceConfig, ServiceRuntimeState } from "./types";
import type { ProcessManager } from "./processManager";

export class ServiceTreeItem extends vscode.TreeItem {
  constructor(
    public readonly service: ServiceConfig,
    public readonly runtime: ServiceRuntimeState,
  ) {
    super(service.name, vscode.TreeItemCollapsibleState.None);
    this.id = service.id;
    this.description = runtime.status;
    this.tooltip = `${service.name} (${service.command} ${(service.args ?? []).join(" ")})`;
    this.contextValue = `service-${runtime.status}`;
    this.iconPath = new vscode.ThemeIcon(iconForStatus(runtime.status));
    this.command = {
      command: "cursorDevPanel.openPanelForService",
      title: "Open Panel",
      arguments: [this],
    };
  }
}

function iconForStatus(status: ServiceRuntimeState["status"]): string {
  switch (status) {
    case "running":
      return "play-circle";
    case "debugging":
      return "debug-alt";
    default:
      return "circle-outline";
  }
}

export class ServicesTreeProvider implements vscode.TreeDataProvider<ServiceTreeItem> {
  private readonly changeEmitter = new vscode.EventEmitter<ServiceTreeItem | undefined | null | void>();
  readonly onDidChangeTreeData = this.changeEmitter.event;

  private services: ServiceConfig[] = [];

  constructor(private readonly processManager: ProcessManager) {}

  setServices(services: ServiceConfig[]): void {
    this.services = services;
    this.refresh();
  }

  getServices(): ServiceConfig[] {
    return this.services;
  }

  findService(serviceId: string): ServiceConfig | undefined {
    return this.services.find((service) => service.id === serviceId);
  }

  refresh(): void {
    this.changeEmitter.fire();
  }

  getTreeItem(element: ServiceTreeItem): vscode.TreeItem {
    return element;
  }

  getChildren(): ServiceTreeItem[] {
    return this.services.map(
      (service) => new ServiceTreeItem(service, this.processManager.getState(service.id)),
    );
  }
}
