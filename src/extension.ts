import * as vscode from "vscode";
import { ServiceOrchestrator } from "./serviceOrchestrator";
import { ServiceTreeItem } from "./servicesTreeProvider";

let orchestrator: ServiceOrchestrator | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  if (!vscode.workspace.workspaceFolders?.length) {
    return;
  }

  orchestrator = new ServiceOrchestrator();
  orchestrator.debugController.registerSessionListeners(context);

  try {
    await orchestrator.reloadServices();
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    void vscode.window.showErrorMessage(`DevPanel: failed to discover services — ${text}`);
  }

  context.subscriptions.push(
    vscode.window.registerTreeDataProvider(
      "devPanel.services",
      orchestrator.treeProvider,
    ),
  );

  const withError = (action: () => Promise<void>) => async () => {
    try {
      await action();
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(`DevPanel: ${text}`);
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("devPanel.open", () => {
      orchestrator?.openPanel(context);
    }),
    vscode.commands.registerCommand(
      "devPanel.refresh",
      withError(async () => {
        await orchestrator?.reloadServices();
      }),
    ),
    vscode.commands.registerCommand(
      "devPanel.start",
      withError(async (target?: string | ServiceTreeItem) => {
        if (!orchestrator) {
          return;
        }
        const serviceId = orchestrator.resolveServiceId(target);
        await orchestrator.start(serviceId);
      }),
    ),
    vscode.commands.registerCommand(
      "devPanel.stop",
      withError(async (target?: string | ServiceTreeItem) => {
        if (!orchestrator) {
          return;
        }
        const serviceId = orchestrator.resolveServiceId(target);
        await orchestrator.stop(serviceId);
      }),
    ),
    vscode.commands.registerCommand(
      "devPanel.restart",
      withError(async (target?: string | ServiceTreeItem) => {
        if (!orchestrator) {
          return;
        }
        const serviceId = orchestrator.resolveServiceId(target);
        await orchestrator.restart(serviceId);
      }),
    ),
    vscode.commands.registerCommand(
      "devPanel.debug",
      withError(async (target?: string | ServiceTreeItem) => {
        if (!orchestrator) {
          return;
        }
        const serviceId = orchestrator.resolveServiceId(target);
        await orchestrator.debug(serviceId, {
          nextTarget: "server",
          browser: "chrome",
        });
        orchestrator.openPanel(context);
      }),
    ),
    vscode.commands.registerCommand("devPanel.openPanelForService", () => {
      orchestrator?.openPanel(context);
    }),
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      void orchestrator?.reloadServices();
    }),
  );

  context.subscriptions.push({
    dispose: () => {
      void orchestrator?.dispose();
      orchestrator = undefined;
    },
  });
}

export function deactivate(): void {
  void orchestrator?.dispose();
  orchestrator = undefined;
}
