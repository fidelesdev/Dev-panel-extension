import { closeOnBackdrop, confirmDialog, showDialog } from "./dialogs";
import { byId, errorMessage, query } from "./dom";

export type EnvModalDeps = {
  read: (serviceId: string) => Promise<{ path: string; content: string }>;
  write: (serviceId: string, content: string) => Promise<void>;
  restart: (serviceId: string) => void;
  notify: (message: string) => void;
};

type OpenOptions = { serviceId: string; serviceName: string; running: boolean; trigger: HTMLElement | null };

/** Embedded `.env` editor (desktop); the extension opens the file in the editor instead. */
export class EnvModal {
  private readonly dialog = byId<HTMLDialogElement>("envDialog");
  private readonly subtitle = query<HTMLElement>(this.dialog, "[data-subtitle]");
  private readonly editor = byId<HTMLTextAreaElement>("envEditor");
  private readonly saveButton = byId<HTMLButtonElement>("btnEnvSave");
  private readonly saveRestartButton = byId<HTMLButtonElement>("btnEnvSaveRestart");
  private serviceId: string | null = null;
  private serviceName = "";
  private original = "";

  constructor(private readonly deps: EnvModalDeps) {
    const requestClose = () => void this.requestClose();
    byId<HTMLButtonElement>("btnEnvCancel").addEventListener("click", requestClose);
    query<HTMLButtonElement>(this.dialog, "[data-dialog-close]").addEventListener("click", requestClose);
    closeOnBackdrop(this.dialog, requestClose);
    this.dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      requestClose();
    });
    this.saveButton.addEventListener("click", () => void this.save(false));
    this.saveRestartButton.addEventListener("click", () => void this.save(true));
    this.editor.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        void this.save(false);
      }
    });
  }

  get isOpen(): boolean {
    return this.dialog.open;
  }

  async open({ serviceId, serviceName, running, trigger }: OpenOptions): Promise<void> {
    this.serviceId = serviceId;
    this.serviceName = serviceName;
    this.original = "";
    this.editor.value = "";
    this.editor.disabled = true;
    this.setSaving(true);
    this.saveRestartButton.hidden = !running;
    this.subtitle.textContent = `${serviceName} · carregando…`;
    showDialog(this.dialog, trigger);
    try {
      const env = await this.deps.read(serviceId);
      if (this.serviceId !== serviceId) return;
      this.subtitle.textContent = `${serviceName} · ${env.path}`;
      this.original = env.content;
      this.editor.value = env.content;
      this.editor.disabled = false;
      this.setSaving(false);
      this.editor.focus();
    } catch (error) {
      this.subtitle.textContent = `Não foi possível ler o arquivo: ${errorMessage(error)}`;
    }
  }

  private get dirty(): boolean {
    return !this.editor.disabled && this.editor.value !== this.original;
  }

  private async requestClose(): Promise<void> {
    if (
      this.dirty &&
      !(await confirmDialog({
        title: "Descartar alterações?",
        message: "As alterações neste .env ainda não foram salvas.",
        confirmLabel: "Descartar",
        danger: true,
      }))
    ) {
      return;
    }
    this.serviceId = null;
    this.dialog.close();
  }

  private setSaving(saving: boolean): void {
    this.saveButton.disabled = saving;
    this.saveRestartButton.disabled = saving;
  }

  private async save(restart: boolean): Promise<void> {
    const serviceId = this.serviceId;
    if (!serviceId || this.editor.disabled) return;
    this.setSaving(true);
    try {
      await this.deps.write(serviceId, this.editor.value);
      this.original = this.editor.value;
      this.serviceId = null;
      this.dialog.close();
      if (restart) this.deps.restart(serviceId);
      this.deps.notify(restart ? `.env de ${this.serviceName} salvo; reiniciando…` : `.env de ${this.serviceName} salvo.`);
    } catch (error) {
      this.subtitle.textContent = `Não foi possível salvar: ${errorMessage(error)}`;
      this.setSaving(false);
    }
  }
}
