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
    void vscode.window.showErrorMessage(`Dev Panel: failed to discover services — ${text}`);
  }

  context.subscriptions.push(
    vscode.window.registerTreeDataProvider(
      "cursorDevPanel.services",
      orchestrator.treeProvider,
    ),
  );

  const withError = (action: () => Promise<void>) => async () => {
    try {
      await action();
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(`Dev Panel: ${text}`);
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("cursorDevPanel.open", () => {
      orchestrator?.openPanel(context);
    }),
    vscode.commands.registerCommand(
      "cursorDevPanel.refresh",
      withError(async () => {
        await orchestrator?.reloadServices();
      }),
    ),
    vscode.commands.registerCommand(
      "cursorDevPanel.start",
      withError(async (target?: string | ServiceTreeItem) => {
        if (!orchestrator) {
          return;
        }
        const serviceId = orchestrator.resolveServiceId(target);
        await orchestrator.start(serviceId);
      }),
    ),
    vscode.commands.registerCommand(
      "cursorDevPanel.stop",
      withError(async (target?: string | ServiceTreeItem) => {
        if (!orchestrator) {
          return;
        }
        const serviceId = orchestrator.resolveServiceId(target);
        await orchestrator.stop(serviceId);
      }),
    ),
    vscode.commands.registerCommand(
      "cursorDevPanel.restart",
      withError(async (target?: string | ServiceTreeItem) => {
        if (!orchestrator) {
          return;
        }
        const serviceId = orchestrator.resolveServiceId(target);
        await orchestrator.restart(serviceId);
      }),
    ),
    vscode.commands.registerCommand(
      "cursorDevPanel.debug",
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
    vscode.commands.registerCommand("cursorDevPanel.openPanelForService", () => {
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
