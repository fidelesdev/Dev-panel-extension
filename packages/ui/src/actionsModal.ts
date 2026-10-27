import type { ServiceSnapshot } from "@devpanel/core/protocol";
import {
  ACTION_COLORS,
  BUILTIN_ACTION_IDS,
  type ActionColor,
  type BuiltinActionId,
  type CustomAction,
} from "@devpanel/core/types";
import { closeOnBackdrop, showDialog } from "./dialogs";
import { byId, query } from "./dom";
import { t, type MessageKey } from "./i18n";

function colorLabel(color: ActionColor): string {
  return t(`color.${color}` as const);
}

const BUILTIN_LABELS: Record<BuiltinActionId, MessageKey> = {
  start: "action.start",
  debug: "action.debug",
  restart: "action.restart",
  stop: "action.stop",
  clear: "actions.label.clear",
  editEnv: "actions.label.editEnv",
};

const BUILTIN_HINTS: Partial<Record<BuiltinActionId, MessageKey>> = {
  restart: "actions.hint.restart",
  stop: "actions.hint.stop",
  editEnv: "actions.hint.editEnv",
};

/** "Limpar logs" lives in the log toolbar, which has no colour to configure. */
const CONFIGURABLE_BUILTINS = BUILTIN_ACTION_IDS.filter((actionId) => actionId !== "clear");

const NEUTRAL_COLORS = new Set<ActionColor>(["primary", "secondary"]);
const AUTOMATIC = "automatic";
/** Slots the panel highlights as the next sensible action (Iniciar while stopped, Parar while running). */
const HIGHLIGHTED_SLOTS = new Set<BuiltinActionId>(["start", "stop"]);

export type SaveActionsPayload = {
  builtins: Record<string, { color: string; command?: string }>;
  customActions: Array<{ id: string; label: string; command: string; color: string }>;
};

export class ActionsModal {
  private readonly dialog = byId<HTMLDialogElement>("actionsDialog");
  private readonly subtitle = query<HTMLElement>(this.dialog, "[data-subtitle]");
  private readonly builtinList = byId<HTMLDivElement>("builtinActionsList");
  private readonly customList = byId<HTMLDivElement>("customActionsList");
  private serviceId: string | null = null;
  /** Colours as stored, so slots the dialog does not edit are saved unchanged. */
  private storedColors: Partial<Record<BuiltinActionId, ActionColor>> = {};

  constructor(private readonly onSave: (serviceId: string, payload: SaveActionsPayload) => void) {
    byId<HTMLButtonElement>("btnAddCustomAction").addEventListener("click", () => {
      const row = this.createCustomRow({
        id: `act-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        label: "",
        command: "",
        color: "secondary",
      });
      this.customList.appendChild(row);
      query<HTMLInputElement>(row, '[data-field="label"]').focus();
    });
    byId<HTMLButtonElement>("btnActionsCancel").addEventListener("click", () => this.close());
    query<HTMLButtonElement>(this.dialog, "[data-dialog-close]").addEventListener("click", () => this.close());
    closeOnBackdrop(this.dialog, () => this.close());
    byId<HTMLButtonElement>("btnActionsSave").addEventListener("click", () => this.save());
  }

  open(service: ServiceSnapshot, trigger: HTMLElement | null): void {
    this.serviceId = service.id;
    this.storedColors = { ...service.actions.colors };
    this.subtitle.textContent = `${service.name} · ${service.cwd}`;
    this.builtinList.textContent = "";
    this.customList.textContent = "";
    for (const actionId of CONFIGURABLE_BUILTINS) {
      this.builtinList.appendChild(this.createBuiltinRow(service, actionId));
    }
    for (const customAction of service.actions.custom) {
      this.customList.appendChild(this.createCustomRow(customAction));
    }
    showDialog(this.dialog, trigger);
    this.builtinList.querySelector("input")?.focus();
  }

  close(): void {
    this.serviceId = null;
    this.dialog.close();
  }

  private save(): void {
    if (!this.serviceId) return;
    const { customActions, firstInvalid } = this.collectCustomActions();
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }
    this.onSave(this.serviceId, { builtins: this.collectBuiltinActions(), customActions });
    this.close();
  }

  private createPreview(label: string, color: ActionColor): HTMLButtonElement {
    const preview = document.createElement("button");
    preview.type = "button";
    preview.className = "button action-preview";
    preview.tabIndex = -1;
    preview.setAttribute("aria-hidden", "true");
    preview.dataset.color = color;
    preview.textContent = label;
    return preview;
  }

  /**
   * Built-in actions get their emphasis from the panel (the next sensible action is highlighted),
   * so for them Destaque/Neutro collapse into one "Automático" choice beside the chromatic colours.
   */
  private createColorSelect(
    color: ActionColor,
    preview: HTMLElement,
    actionLabel: string,
    builtinId: BuiltinActionId | null,
  ): HTMLSelectElement {
    const builtin = builtinId !== null;
    const automaticPreview = builtinId && HIGHLIGHTED_SLOTS.has(builtinId) ? "primary" : "";
    const select = document.createElement("select");
    select.className = "select";
    select.dataset.field = "color";
    select.setAttribute("aria-label", t("actions.colorLabel", { action: actionLabel }));
    const colorChoices = (builtin ? ACTION_COLORS.filter((colorId) => !NEUTRAL_COLORS.has(colorId)) : ACTION_COLORS).map(
      (colorId) => ({ value: colorId, label: colorLabel(colorId) }),
    );
    const choices = builtin ? [{ value: AUTOMATIC, label: t("color.automatic") }, ...colorChoices] : colorChoices;
    for (const choice of choices) {
      const option = document.createElement("option");
      option.value = choice.value;
      option.textContent = choice.label;
      select.appendChild(option);
    }
    select.value = builtin && NEUTRAL_COLORS.has(color) ? AUTOMATIC : color;
    const syncPreview = () => {
      preview.dataset.color = select.value === AUTOMATIC ? automaticPreview : select.value;
    };
    select.addEventListener("change", syncPreview);
    syncPreview();
    return select;
  }

  private createCommandInput(value: string, actionLabel: string): HTMLInputElement {
    const input = document.createElement("input");
    input.type = "text";
    input.dataset.field = "command";
    input.value = value;
    input.spellcheck = false;
    input.className = "input mono";
    input.autocomplete = "off";
    input.setAttribute("aria-label", t("actions.commandLabel", { action: actionLabel }));
    input.addEventListener("input", () => {
      input.dataset.invalid = "false";
    });
    return input;
  }

  private createBuiltinRow(service: ServiceSnapshot, actionId: BuiltinActionId): HTMLDivElement {
    const label = t(BUILTIN_LABELS[actionId]);
    const color = service.actions.colors[actionId];
    const row = document.createElement("div");
    row.className = "action-row";
    row.dataset.actionId = actionId;
    const preview = this.createPreview(label, color);
    row.appendChild(preview);

    const commandConfig =
      actionId === "start"
        ? { value: service.actions.startCommand, fallback: service.actions.defaultStartCommand }
        : actionId === "debug"
          ? { value: service.actions.debugCommand, fallback: service.actions.defaultDebugCommand }
          : null;

    let restoreButton: HTMLButtonElement | null = null;
    if (commandConfig) {
      const input = this.createCommandInput(commandConfig.value || commandConfig.fallback, label);
      input.placeholder = commandConfig.fallback;
      row.appendChild(input);
      restoreButton = document.createElement("button");
      restoreButton.type = "button";
      restoreButton.className = "button";
      restoreButton.textContent = t("action.restore");
      restoreButton.setAttribute("aria-label", t("actions.restoreLabel", { action: label }));
      restoreButton.addEventListener("click", () => {
        input.value = commandConfig.fallback;
      });
    } else {
      const hint = document.createElement("div");
      hint.className = "action-hint";
      const hintKey = BUILTIN_HINTS[actionId];
      hint.textContent = hintKey ? t(hintKey) : "";
      row.appendChild(hint);
    }

    row.appendChild(this.createColorSelect(color, preview, label, actionId));
    row.appendChild(restoreButton ?? document.createElement("span"));
    return row;
  }

  private createCustomRow(customAction: CustomAction): HTMLDivElement {
    const actionLabel = customAction.label || t("actions.newAction");
    const row = document.createElement("div");
    row.className = "action-row custom-action-row";
    row.dataset.actionId = customAction.id;
    const preview = this.createPreview(actionLabel, customAction.color);
    row.appendChild(preview);

    const labelInput = document.createElement("input");
    labelInput.type = "text";
    labelInput.dataset.field = "label";
    labelInput.value = customAction.label;
    labelInput.placeholder = t("actions.namePlaceholder");
    labelInput.className = "input";
    labelInput.autocomplete = "off";
    labelInput.setAttribute("aria-label", t("actions.namePlaceholder"));
    labelInput.addEventListener("input", () => {
      labelInput.dataset.invalid = "false";
      preview.textContent = labelInput.value || t("actions.newAction");
    });
    row.appendChild(labelInput);

    const commandInput = this.createCommandInput(customAction.command, actionLabel);
    commandInput.placeholder = t("actions.commandPlaceholder");
    row.appendChild(commandInput);

    row.appendChild(this.createColorSelect(customAction.color, preview, actionLabel, null));

    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "button";
    removeButton.textContent = t("action.remove");
    removeButton.setAttribute("aria-label", t("actions.removeLabel", { action: actionLabel }));
    removeButton.addEventListener("click", () => row.remove());
    row.appendChild(removeButton);
    return row;
  }

  private collectBuiltinActions(): SaveActionsPayload["builtins"] {
    const builtins: SaveActionsPayload["builtins"] = {};
    for (const actionId of BUILTIN_ACTION_IDS) {
      const stored = this.storedColors[actionId] ?? "secondary";
      const row = this.builtinList.querySelector<HTMLDivElement>(`.action-row[data-action-id="${actionId}"]`);
      if (!row) {
        builtins[actionId] = { color: stored };
        continue;
      }
      const picked = query<HTMLSelectElement>(row, '[data-field="color"]').value;
      const commandInput = row.querySelector<HTMLInputElement>('[data-field="command"]');
      builtins[actionId] = {
        color: picked === AUTOMATIC ? (NEUTRAL_COLORS.has(stored) ? stored : "secondary") : picked,
        ...(commandInput ? { command: commandInput.value.trim() } : {}),
      };
    }
    return builtins;
  }

  private collectCustomActions(): {
    customActions: SaveActionsPayload["customActions"];
    firstInvalid: HTMLInputElement | null;
  } {
    const customActions: SaveActionsPayload["customActions"] = [];
    let firstInvalid: HTMLInputElement | null = null;
    for (const row of this.customList.querySelectorAll<HTMLDivElement>(".action-row")) {
      const labelInput = query<HTMLInputElement>(row, '[data-field="label"]');
      const commandInput = query<HTMLInputElement>(row, '[data-field="command"]');
      const label = labelInput.value.trim();
      const command = commandInput.value.trim();
      labelInput.dataset.invalid = label ? "false" : "true";
      commandInput.dataset.invalid = command ? "false" : "true";
      firstInvalid ??= !label ? labelInput : !command ? commandInput : null;
      customActions.push({
        id: row.dataset.actionId ?? "",
        label,
        command,
        color: query<HTMLSelectElement>(row, '[data-field="color"]').value,
      });
    }
    return { customActions, firstInvalid };
  }
}
