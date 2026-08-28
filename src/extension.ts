import * as vscode from "vscode";
import { ServiceOrchestrator } from "./serviceOrchestrator";
import { ServiceTreeItem } from "./servicesTreeProvider";

let orchestrator: ServiceOrchestrator | undefined;
let extensionContext: vscode.ExtensionContext | undefined;
let orchestratorInit: Promise<void> | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  extensionContext = context;
  registerCommands(context);
  registerStatusBarItem(context);

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      void ensureOrchestrator(context);
    }),
  );

  // Register tree view immediately so the activity bar container stays valid.
  await ensureOrchestrator(context);
}

export function deactivate(): void {
  void orchestrator?.dispose();
  orchestrator = undefined;
  orchestratorInit = undefined;
}

function registerCommands(context: vscode.ExtensionContext): void {
  const withError =
    <Args extends unknown[]>(action: (...args: Args) => Promise<void>) =>
    async (...args: Args) => {
      try {
        await action(...args);
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        void vscode.window.showErrorMessage(`DevPanel: ${text}`);
      }
    };

  context.subscriptions.push(
    vscode.commands.registerCommand(
      "devPanel.open",
      withError(async () => {
        const activeContext = extensionContext ?? context;
        await ensureOrchestrator(activeContext);
        if (!vscode.workspace.workspaceFolders?.length) {
          void vscode.window.showInformationMessage(
            "DevPanel: abra uma pasta no workspace para listar serviços.",
          );
          return;
        }
        orchestrator?.openPanel(activeContext);
      }),
    ),
    vscode.commands.registerCommand(
      "devPanel.refresh",
      withError(async () => {
        await ensureOrchestrator(context);
        await orchestrator?.reloadServices();
      }),
    ),
    vscode.commands.registerCommand(
      "devPanel.start",
      withError(async (target?: string | ServiceTreeItem) => {
        const active = await requireOrchestrator(context);
        const serviceId = active.resolveServiceId(target);
        await active.start(serviceId);
      }),
    ),
    vscode.commands.registerCommand(
      "devPanel.stop",
      withError(async (target?: string | ServiceTreeItem) => {
        const active = await requireOrchestrator(context);
        const serviceId = active.resolveServiceId(target);
        await active.stop(serviceId);
      }),
    ),
    vscode.commands.registerCommand(
      "devPanel.restart",
      withError(async (target?: string | ServiceTreeItem) => {
        const active = await requireOrchestrator(context);
        const serviceId = active.resolveServiceId(target);
        await active.restart(serviceId);
      }),
    ),
    vscode.commands.registerCommand(
      "devPanel.debug",
      withError(async (target?: string | ServiceTreeItem) => {
        const activeContext = extensionContext ?? context;
        const active = await requireOrchestrator(activeContext);
        const serviceId = active.resolveServiceId(target);
        await active.debug(serviceId, {
          nextTarget: "server",
          browser: "chrome",
        });
        active.openPanel(activeContext);
      }),
    ),
    vscode.commands.registerCommand(
      "devPanel.openPanelForService",
      withError(async () => {
        const activeContext = extensionContext ?? context;
        await ensureOrchestrator(activeContext);
        orchestrator?.openPanel(activeContext);
      }),
    ),
  );
}

function registerStatusBarItem(context: vscode.ExtensionContext): void {
  const statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    50,
  );
  statusBarItem.name = "DevPanel";
  statusBarItem.command = "devPanel.open";
  statusBarItem.text = "$(layout-panel) DevPanel";
  statusBarItem.tooltip = "Abrir painel DevPanel";
  statusBarItem.show();
  context.subscriptions.push(statusBarItem);
}

async function ensureOrchestrator(context: vscode.ExtensionContext): Promise<void> {
  if (orchestrator) {
    return;
  }
  if (orchestratorInit) {
    await orchestratorInit;
    return;
  }

  orchestratorInit = (async () => {
    const instance = new ServiceOrchestrator();
    instance.debugController.registerSessionListeners(context);

    const treeView = vscode.window.createTreeView("devPanel.services", {
      treeDataProvider: instance.treeProvider,
    });
    treeView.onDidChangeVisibility((event) => {
      if (!event.visible) {
        return;
      }
      const activeContext = extensionContext ?? context;
      if (!vscode.workspace.workspaceFolders?.length) {
        void vscode.window.showInformationMessage(
          "DevPanel: abra uma pasta no workspace para listar serviços.",
        );
        return;
      }
      instance.openPanel(activeContext);
    });
    context.subscriptions.push(treeView);

    if (vscode.workspace.workspaceFolders?.length) {
      try {
        await instance.reloadServices();
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        void vscode.window.showErrorMessage(`DevPanel: failed to discover services — ${text}`);
      }
    }

    context.subscriptions.push({
      dispose: () => {
        void instance.dispose();
        if (orchestrator === instance) {
          orchestrator = undefined;
        }
      },
    });

    orchestrator = instance;
  })();

  try {
    await orchestratorInit;
  } finally {
    orchestratorInit = undefined;
  }
}

async function requireOrchestrator(
  context: vscode.ExtensionContext,
): Promise<ServiceOrchestrator> {
  await ensureOrchestrator(context);
  if (!vscode.workspace.workspaceFolders?.length) {
    throw new Error("Abra uma pasta no workspace antes de usar o DevPanel.");
  }
  if (!orchestrator) {
    throw new Error("DevPanel ainda está iniciando. Tente novamente em instantes.");
  }
  return orchestrator;
}
