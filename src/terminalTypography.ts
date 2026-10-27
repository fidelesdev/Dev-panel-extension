import * as vscode from "vscode";

export type TerminalTypography = {
  fontFamily: string;
  fontSize: number;
  fontWeight: string | number;
  fontWeightBold: string | number;
  letterSpacing: number;
  lineHeight: number;
};

const TERMINAL_FONT_FALLBACKS = [
  "MesloLGS NF",
  "Symbols Nerd Font Mono",
  "JetBrainsMono Nerd Font",
  "FiraCode Nerd Font Mono",
  "Hack Nerd Font Mono",
  "Noto Mono Nerd Font",
  "Menlo",
  "Monaco",
  "Courier New",
  "monospace",
] as const;

/** Mirrors the integrated terminal font so the embedded xterm looks the same. */
export function resolveTerminalTypography(): TerminalTypography {
  const terminal = vscode.workspace.getConfiguration("terminal.integrated");
  const editor = vscode.workspace.getConfiguration("editor");

  const configuredFamily =
    readStringSetting(terminal, "fontFamily") || readStringSetting(editor, "fontFamily");
  const fallbacks = TERMINAL_FONT_FALLBACKS.map(quoteFontName).join(", ");
  const fontFamily = configuredFamily ? `${configuredFamily}, ${fallbacks}` : fallbacks;

  const fontSize =
    readPositiveNumber(terminal.get("fontSize")) ?? readPositiveNumber(editor.get("fontSize")) ?? 13;

  return {
    fontFamily,
    fontSize: Math.round(fontSize),
    fontWeight: readFontWeight(terminal.get("fontWeight")) ?? "normal",
    fontWeightBold: readFontWeight(terminal.get("fontWeightBold")) ?? "bold",
    letterSpacing: readFiniteNumber(terminal.get("letterSpacing")) ?? 0,
    lineHeight: readPositiveNumber(terminal.get("lineHeight")) ?? 1,
  };
}

function quoteFontName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) {
    return "monospace";
  }
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed;
  }
  if (/^[a-zA-Z0-9_-]+$/.test(trimmed)) {
    return trimmed;
  }
  return `"${trimmed.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function readStringSetting(config: vscode.WorkspaceConfiguration, key: string): string | undefined {
  const value = config.get<string>(key);
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readPositiveNumber(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return value;
}

function readFiniteNumber(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }
  return value;
}

function readFontWeight(value: unknown): string | number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  return undefined;
}
