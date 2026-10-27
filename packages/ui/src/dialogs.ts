import { t } from "./i18n";
import { icon } from "./icons";

/** Opens a native modal dialog and gives focus back to the trigger when it closes. */
export function showDialog(dialog: HTMLDialogElement, trigger: HTMLElement | null): void {
  if (dialog.open) return;
  dialog.showModal();
  dialog.addEventListener("close", () => trigger?.focus(), { once: true });
}

/**
 * Clicks on the backdrop land on the dialog element itself. A text selection dragged out of an
 * input also ends there, so the press must have started on the backdrop too.
 */
export function closeOnBackdrop(dialog: HTMLDialogElement, onClose: () => void = () => dialog.close()): void {
  let pressedOnBackdrop = false;
  dialog.addEventListener("pointerdown", (event) => {
    pressedOnBackdrop = event.target === dialog;
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog && pressedOnBackdrop) onClose();
    pressedOnBackdrop = false;
  });
}

export function dialogHeader(titleId: string, title: string, closeLabel: string): string {
  return `
    <header class="dialog-head">
      <div class="dialog-heading">
        <h2 id="${titleId}" class="dialog-title">${title}</h2>
        <p class="dialog-sub" data-subtitle></p>
      </div>
      <button type="button" class="button icon" data-dialog-close aria-label="${closeLabel}">${icon("close")}</button>
    </header>`;
}

type ConfirmOptions = {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
};

type PromptOptions = {
  title: string;
  label: string;
  value: string;
  placeholder?: string;
  hint?: string;
  confirmLabel: string;
};

function buildDialog(className: string, titleId: string, title: string): HTMLDialogElement {
  const dialog = document.createElement("dialog");
  dialog.className = `dialog ${className}`;
  dialog.setAttribute("aria-labelledby", titleId);
  dialog.innerHTML = `<form method="dialog" class="dialog-form">${dialogHeader(titleId, "", t("action.close"))}<div class="dialog-content"></div><footer class="dialog-foot"></footer></form>`;
  const heading = dialog.querySelector<HTMLElement>(`#${titleId}`);
  if (heading) heading.textContent = title;
  dialog.querySelector("[data-dialog-close]")?.addEventListener("click", () => dialog.close());
  closeOnBackdrop(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.appendChild(dialog);
  return dialog;
}

function footerButtons(dialog: HTMLDialogElement, confirmLabel: string, danger: boolean): HTMLButtonElement {
  const footer = dialog.querySelector<HTMLElement>(".dialog-foot");
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "button";
  cancel.textContent = t("action.cancel");
  cancel.addEventListener("click", () => dialog.close());
  const confirm = document.createElement("button");
  confirm.type = "submit";
  confirm.value = "confirm";
  confirm.className = danger ? "button danger" : "button primary";
  confirm.textContent = confirmLabel;
  footer?.append(cancel, confirm);
  return confirm;
}

/** Resolves true only when the user picks the confirm button. */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const dialog = buildDialog("dialog-small", "confirmTitle", options.title);
  const message = document.createElement("p");
  message.className = "dialog-text";
  message.textContent = options.message;
  dialog.querySelector(".dialog-content")?.appendChild(message);
  const confirm = footerButtons(dialog, options.confirmLabel, Boolean(options.danger));
  showDialog(dialog, trigger);
  (options.danger ? dialog.querySelector<HTMLButtonElement>(".dialog-foot .button") : confirm)?.focus();
  return new Promise((resolve) =>
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true }),
  );
}

/** Resolves with the trimmed text, or null when cancelled. */
export function promptDialog(options: PromptOptions): Promise<string | null> {
  const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const dialog = buildDialog("dialog-small", "promptTitle", options.title);
  const field = document.createElement("label");
  field.className = "field";
  const caption = document.createElement("span");
  caption.className = "field-label";
  caption.textContent = options.label;
  const input = document.createElement("input");
  input.className = "input";
  input.type = "text";
  input.name = "value";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.value = options.value;
  input.placeholder = options.placeholder ?? "";
  field.append(caption, input);
  if (options.hint) {
    const hint = document.createElement("span");
    hint.className = "field-hint";
    hint.textContent = options.hint;
    field.appendChild(hint);
  }
  dialog.querySelector(".dialog-content")?.appendChild(field);
  footerButtons(dialog, options.confirmLabel, false);
  showDialog(dialog, trigger);
  input.select();
  return new Promise((resolve) =>
    dialog.addEventListener(
      "close",
      () => resolve(dialog.returnValue === "confirm" ? input.value.trim() : null),
      { once: true },
    ),
  );
}
