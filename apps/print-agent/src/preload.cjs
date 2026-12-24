// Runs before the window's page, in Electron's sandbox. A sandboxed preload must be plain CommonJS
// and can only use the electron module. It gives the page exactly three things, and nothing else:
// no Node.js, no raw IPC and no access to the saved login.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a sandboxed preload can only use require.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("printAgent", {
  /** What the program is doing now. Never contains the login or any key. */
  getStatus: () => ipcRenderer.invoke("agent:status"),
  /** Sends the owner's one-time code. */
  pair: (code) => ipcRenderer.invoke("agent:pair", String(code).slice(0, 40)),
  /** Calls back with each new status. Returns a function that stops it. */
  onStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("agent:status", listener);
    return () => ipcRenderer.removeListener("agent:status", listener);
  },
});
