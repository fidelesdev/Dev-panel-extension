import type {
  InspectorInfo,
  Method,
  MethodParams,
  MethodResult,
  PanelEvent,
  RequestEnvelope,
} from "@devpanel/core/protocol";

export type Transport = {
  request<M extends Method>(method: M, params: MethodParams<M>): Promise<MethodResult<M>>;
  onEvent(listener: (event: PanelEvent) => void): () => void;
};

export type Density = "comfortable" | "compact";
export type Appearance = "system" | "light" | "dark";

const APPEARANCES: readonly Appearance[] = ["system", "light", "dark"];

export type PersistedUiState = {
  activeProjectId?: string;
  density?: Density;
  appearance?: Appearance;
  /** Last selected service per project id. */
  selectedServices?: Record<string, string>;
};

/** Things the panel needs from its host shell beyond the backend protocol. */
export type HostBridge = {
  pickFolder(): Promise<string | null>;
  /** Hosts that can open multi-root projects from a `.code-workspace` file. */
  pickWorkspaceFile?(): Promise<string | null>;
  openUrl(url: string): Promise<void>;
  clipboardWrite(text: string): Promise<void>;
  clipboardRead(): Promise<string>;
  loadState(): PersistedUiState;
  saveState(state: PersistedUiState): void;
  openDevTools?(inspector: InspectorInfo): Promise<void>;
  /** Hosts with their own theme (desktop) offer light/dark; the extension follows the editor. */
  supportsAppearance?: boolean;
};

export type TerminalTypography = {
  fontFamily: string;
  fontSize: number;
  fontWeight: string | number;
  fontWeightBold: string | number;
  letterSpacing: number;
  lineHeight: number;
};

export type RpcClient = Transport & {
  /** Feed every inbound message (responses and events) from the host channel. */
  receive(message: unknown): void;
};

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const DEFAULT_TYPOGRAPHY: TerminalTypography = {
  fontFamily: "monospace",
  fontSize: 13,
  fontWeight: "normal",
  fontWeightBold: "bold",
  letterSpacing: 0,
  lineHeight: 1,
};

export function parseTerminalTypography(raw: string | undefined): TerminalTypography {
  let parsed: unknown;
  try {
    parsed = raw ? JSON.parse(raw) : undefined;
  } catch {
    parsed = undefined;
  }
  if (!isRecord(parsed)) {
    return DEFAULT_TYPOGRAPHY;
  }
  const readWeight = (value: unknown, fallback: string | number) =>
    typeof value === "string" || typeof value === "number" ? value : fallback;
  const readNumber = (value: unknown, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return {
    fontFamily: typeof parsed.fontFamily === "string" ? parsed.fontFamily : DEFAULT_TYPOGRAPHY.fontFamily,
    fontSize: readNumber(parsed.fontSize, DEFAULT_TYPOGRAPHY.fontSize),
    fontWeight: readWeight(parsed.fontWeight, DEFAULT_TYPOGRAPHY.fontWeight),
    fontWeightBold: readWeight(parsed.fontWeightBold, DEFAULT_TYPOGRAPHY.fontWeightBold),
    letterSpacing: readNumber(parsed.letterSpacing, DEFAULT_TYPOGRAPHY.letterSpacing),
    lineHeight: readNumber(parsed.lineHeight, DEFAULT_TYPOGRAPHY.lineHeight),
  };
}

export function parsePersistedState(value: unknown): PersistedUiState {
  if (!isRecord(value)) {
    return {};
  }
  const selected = isRecord(value.selectedServices) ? value.selectedServices : {};
  return {
    activeProjectId: typeof value.activeProjectId === "string" ? value.activeProjectId : undefined,
    density: value.density === "compact" || value.density === "comfortable" ? value.density : undefined,
    appearance: APPEARANCES.find((appearance) => appearance === value.appearance),
    selectedServices: Object.fromEntries(
      Object.entries(selected).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    ),
  };
}

export function createRpcClient(
  post: (envelope: RequestEnvelope) => void | Promise<void>,
): RpcClient {
  let nextId = 1;
  const pending = new Map<number, Pending>();
  const listeners = new Set<(event: PanelEvent) => void>();

  return {
    request<M extends Method>(method: M, params: MethodParams<M>): Promise<MethodResult<M>> {
      const id = nextId++;
      return new Promise<MethodResult<M>>((resolve, reject) => {
        pending.set(id, {
          // Results come from the wire; the backend validated the method contract.
          resolve: (value) => resolve(value as MethodResult<M>),
          reject,
        });
        Promise.resolve(post({ kind: "request", id, method, params })).catch((error: unknown) => {
          pending.delete(id);
          reject(error instanceof Error ? error : new Error(String(error)));
        });
      });
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    receive(message) {
      if (!isRecord(message)) {
        return;
      }
      if (message.kind === "response" && typeof message.id === "number") {
        const entry = pending.get(message.id);
        if (!entry) {
          return;
        }
        pending.delete(message.id);
        if (message.ok === true) {
          entry.resolve(message.result);
        } else {
          entry.reject(new Error(typeof message.error === "string" ? message.error : "Request failed"));
        }
        return;
      }
      if (message.kind === "event" && typeof message.event === "string") {
        const event = { event: message.event, payload: message.payload } as PanelEvent;
        for (const listener of listeners) {
          listener(event);
        }
      }
    },
  };
}
