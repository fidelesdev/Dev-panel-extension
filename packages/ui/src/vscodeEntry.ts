import { byId } from "./dom";
import { createRpcClient, mountDevPanel, parsePersistedState, parseTerminalTypography } from "./index";

type VsCodeApi = {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
};

declare function acquireVsCodeApi(): VsCodeApi;

const vscodeApi = acquireVsCodeApi();
const rpc = createRpcClient((envelope) => vscodeApi.postMessage(envelope));
window.addEventListener("message", (event: MessageEvent<unknown>) => rpc.receive(event.data));

const root = byId<HTMLDivElement>("app");

void mountDevPanel(root, {
  transport: rpc,
  terminalTypography: parseTerminalTypography(root.dataset.terminalTypography),
  languages: root.dataset.language ? [root.dataset.language] : undefined,
  host: {
    pickFolder: () => rpc.request("host.pickFolder", {}),
    openUrl: (url) => rpc.request("host.openUrl", { url }),
    clipboardWrite: (text) => rpc.request("host.clipboardWrite", { text }),
    clipboardRead: () => rpc.request("host.clipboardRead", {}),
    loadState: () => parsePersistedState(vscodeApi.getState()),
    saveState: (state) => vscodeApi.setState(state),
  },
});
