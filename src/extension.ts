import * as vscode from "vscode";
import { ServiceOrchestrator } from "./serviceOrchestrator";
import { ServiceTreeItem } from "./servicesTreeProvider";

let orchestrator: ServiceOrchestrator | undefined;
let extensionContext: vscode.ExtensionContext | undefined;
let orchestratorInit: Promise<void> | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  extensionContext = context;
  registerCommands(context);

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      void ensureOrchestrator(context);
    }),
  );

  await ensureOrchestrator(context);
}

export function deactivate(): void {
  void orchestrator?.dispose();
  orchestrator = undefined;
  orchestratorInit = undefined;
}

function registerCommands(context: vscode.ExtensionContext): void {
  const withError = (action: () => Promise<void>) => async () => {
    try {
      await action();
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
        if (!orchestrator) {
          void vscode.window.showInformationMessage(
            "DevPanel: abra uma pasta no workspace para listar serviços.",
          );
          return;
        }
        orchestrator.openPanel(activeContext);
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

async function ensureOrchestrator(context: vscode.ExtensionContext): Promise<void> {
  if (!vscode.workspace.workspaceFolders?.length) {
    return;
  }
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

    context.subscriptions.push(
      vscode.window.registerTreeDataProvider("devPanel.services", instance.treeProvider),
    );

    try {
      await instance.reloadServices();
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(`DevPanel: failed to discover services — ${text}`);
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
