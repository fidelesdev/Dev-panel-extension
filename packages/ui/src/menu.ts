export type MenuItem = {
  key: string;
  label: string;
  onSelect: () => void;
  /** Rendered as a checkable item (`menuitemcheckbox`, or `menuitemradio` with `radio`). */
  checked?: boolean;
  /** One choice of a set, e.g. the theme. */
  radio?: boolean;
  danger?: boolean;
  /** Draws a divider above the item; keeps risky items away from routine ones. */
  separated?: boolean;
};

/** Popover menu anchored to a trigger button; items are rebuilt on every open. */
export class PopoverMenu {
  private readonly list = document.createElement("div");
  private openListeners: AbortController | null = null;

  constructor(
    private readonly trigger: HTMLButtonElement,
    private readonly items: () => MenuItem[],
  ) {
    this.list.className = "menu";
    this.list.setAttribute("role", "menu");
    this.list.hidden = true;
    this.list.id = `${trigger.id || "menu"}-list`;
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-controls", this.list.id);
    document.body.appendChild(this.list);
    trigger.addEventListener("click", () => (this.isOpen ? this.close() : this.open()));
    this.list.addEventListener("keydown", (event) => this.handleKey(event));
  }

  get isOpen(): boolean {
    return !this.list.hidden;
  }

  open(): void {
    const items = this.items();
    if (!items.length) return;
    this.render(items);
    const rect = this.trigger.getBoundingClientRect();
    this.list.hidden = false;
    const width = this.list.offsetWidth;
    this.list.style.top = `${Math.round(rect.bottom + 4)}px`;
    this.list.style.left = `${Math.round(Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)))}px`;
    this.trigger.setAttribute("aria-expanded", "true");
    this.menuItems()[0]?.focus();
    // Positioned once against the trigger; triggers sit in non-scrolling chrome, so only a resize moves them.
    this.openListeners = new AbortController();
    const { signal } = this.openListeners;
    document.addEventListener(
      "mousedown",
      (event) => {
        const target = event.target;
        if (target instanceof Node && !this.list.contains(target) && !this.trigger.contains(target)) this.close(false);
      },
      { signal },
    );
    window.addEventListener("resize", () => this.close(false), { signal });
  }

  close(restoreFocus = true): void {
    if (!this.isOpen) return;
    this.list.hidden = true;
    this.trigger.setAttribute("aria-expanded", "false");
    this.openListeners?.abort();
    this.openListeners = null;
    if (restoreFocus) this.trigger.focus();
  }

  private render(items: MenuItem[]): void {
    this.list.textContent = "";
    for (const item of items) {
      if (item.separated) {
        const divider = document.createElement("div");
        divider.className = "menu-divider";
        divider.setAttribute("role", "separator");
        this.list.appendChild(divider);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "menu-item";
      button.tabIndex = -1;
      button.dataset.key = item.key;
      button.dataset.danger = String(Boolean(item.danger));
      button.textContent = item.label;
      if (item.checked === undefined) {
        button.setAttribute("role", "menuitem");
      } else {
        button.setAttribute("role", item.radio ? "menuitemradio" : "menuitemcheckbox");
        button.setAttribute("aria-checked", String(item.checked));
      }
      button.addEventListener("click", () => {
        this.close();
        item.onSelect();
      });
      this.list.appendChild(button);
    }
  }

  private menuItems(): HTMLButtonElement[] {
    return [...this.list.querySelectorAll<HTMLButtonElement>(".menu-item")];
  }

  private handleKey(event: KeyboardEvent): void {
    const items = this.menuItems();
    const index = items.findIndex((item) => item === document.activeElement);
    const focusAt = (next: number) => items[(next + items.length) % items.length]?.focus();
    switch (event.key) {
      case "ArrowDown":
        focusAt(index + 1);
        break;
      case "ArrowUp":
        focusAt(index - 1);
        break;
      case "Home":
        focusAt(0);
        break;
      case "End":
        focusAt(items.length - 1);
        break;
      case "Escape":
        this.close();
        break;
      case "Tab":
        this.close(false);
        return;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }
}
