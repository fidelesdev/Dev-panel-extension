import { t } from "./i18n";
import { icon } from "./icons";

export type ToastTone = "info" | "success" | "error";

export type ToastAction = { label: string; onSelect: () => void };

const DURATION_MS: Record<ToastTone, number> = { info: 4000, success: 4000, error: 10000 };
const MAX_TOASTS = 3;

/** Transient notices in a corner; errors stay longer and are announced assertively. */
export class Toasts {
  constructor(private readonly root: HTMLElement) {}

  show(tone: ToastTone, message: string, action?: ToastAction): void {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.dataset.tone = tone;
    if (tone === "error") toast.setAttribute("role", "alert");

    const text = document.createElement("p");
    text.className = "toast-text";
    text.textContent = message;
    toast.appendChild(text);

    let timer = 0;
    const dismiss = () => {
      window.clearTimeout(timer);
      toast.remove();
    };
    if (action) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button small";
      button.textContent = action.label;
      button.addEventListener("click", () => {
        dismiss();
        action.onSelect();
      });
      toast.appendChild(button);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.className = "button icon small";
    close.setAttribute("aria-label", t("toasts.dismiss"));
    close.innerHTML = icon("close");
    close.addEventListener("click", dismiss);
    toast.appendChild(close);

    const schedule = () => {
      timer = window.setTimeout(dismiss, DURATION_MS[tone]);
    };
    toast.addEventListener("mouseenter", () => window.clearTimeout(timer));
    toast.addEventListener("mouseleave", schedule);
    toast.addEventListener("focusin", () => window.clearTimeout(timer));
    toast.addEventListener("focusout", (event) => {
      if (!(event.relatedTarget instanceof Node && toast.contains(event.relatedTarget))) schedule();
    });
    schedule();

    this.root.appendChild(toast);
    while (this.root.children.length > MAX_TOASTS) {
      this.root.firstElementChild?.remove();
    }
  }
}
