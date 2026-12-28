// The print program's window, run by Electron. Start it with: pnpm --filter @print-shop/print-agent start
//
// Follows Electron's security checklist (electronjs.org/docs/latest/tutorial/security):
// - The window has no Node.js, runs sandboxed and isolated, and loads only our own files through app://, never from local file links.
// - A strict Content-Security-Policy: only our own script and style, no outside connections at all.
// - No navigation, no new windows, no webviews, and every permission request is refused.
// - The window can only ask for the status and send a pairing code. Each request is checked to come from our window.
// - The login stays in this main process. The window never sees it, or any key. On disk it is protected by
//   Windows (DPAPI), for this Windows user on this PC.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { app, BrowserWindow, ipcMain, Menu, protocol, session, type IpcMainInvokeEvent } from "electron";
import { APP_NAME } from "@print-shop/shared";
import { Agent } from "./agent.ts";
import { siteUrl } from "./config.ts";
import { connect } from "./connection.ts";
import { readRealSwitch } from "./real-printers.ts";
import { readTestSwitch } from "./test-printers.ts";
import { listWindowsPrinters } from "./windows-printers.ts";
import { windowsCipher } from "./windows-protect.ts";

const WINDOW_DIR = path.join(import.meta.dirname, "window");
const ORIGIN = "app://window";
/** The only files the window can load. */
const FILES: Record<string, string> = {
  "/index.html": "text/html; charset=utf-8",
  "/window.js": "text/javascript; charset=utf-8",
  "/window.css": "text/css; charset=utf-8",
};
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'none'; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true } }]);

// A developer's copy can keep its login in another folder, so tests never touch the real one.
// The installed program always uses its normal folder.
if (!app.isPackaged && process.env.PRINT_AGENT_DATA_DIR) app.setPath("userData", process.env.PRINT_AGENT_DATA_DIR);

// Only one copy runs at a time, so two programs never send for the same PC.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void start();
}

async function start(): Promise<void> {
  await app.whenReady();

  const site = siteUrl(process.env, app.isPackaged);
  const testSwitch = readTestSwitch(process.env.PRINT_AGENT_TEST_PRINTERS, { isPackaged: app.isPackaged, siteUrl: site.ok ? site.url : "" });
  const agent = new Agent({
    site,
    testSwitch,
    realSwitch: readRealSwitch(process.env.PRINT_AGENT_REAL_PRINTERS, {
      isPackaged: app.isPackaged,
      testPrinters: new Set(testSwitch.state === "on" ? testSwitch.printers.keys() : []),
    }),
    loginFile: path.join(app.getPath("userData"), "login.bin"),
    // Windows' own protection for this user on this PC (DPAPI). See windows-protect.ts for why not safeStorage.
    cipher: windowsCipher,
    listPrinters: listWindowsPrinters,
    connect,
    isPackaged: app.isPackaged,
    jobsFolder: path.join(app.getPath("userData"), "jobs"),
    printLogFile: path.join(app.getPath("userData"), "print-log.json"),
  });

  lockDown();
  protocol.handle("app", serveWindowFile);

  ipcMain.handle("agent:status", (event) => {
    checkSender(event);
    return agent.getStatus();
  });
  ipcMain.handle("agent:pair", async (event, code: unknown) => {
    checkSender(event);
    if (typeof code !== "string" || code.length > 40) return;
    await agent.pair(code);
  });

  const window = new BrowserWindow({
    width: 720,
    height: 760,
    title: APP_NAME,
    show: false,
    webPreferences: {
      preload: path.join(import.meta.dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  window.once("ready-to-show", () => window.show());
  window.on("page-title-updated", (event) => event.preventDefault());
  agent.onChange((status) => {
    if (!window.isDestroyed()) window.webContents.send("agent:status", status);
  });
  await window.loadURL(`${ORIGIN}/index.html`);

  app.on("second-instance", () => {
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.on("window-all-closed", async () => {
    await agent.stop();
    app.quit();
  });

  await agent.start();
}

/** Refuses everything the window does not need. */
function lockDown(): void {
  if (app.isPackaged) Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-navigate", (event) => event.preventDefault());
    contents.on("will-redirect", (event) => event.preventDefault());
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
  });
}

/** Serves only the files listed above, with the security policy on each answer. */
async function serveWindowFile(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const type = url.host === "window" ? FILES[url.pathname] : undefined;
  if (!type) return new Response("Not found", { status: 404 });
  const body = await readFile(path.join(WINDOW_DIR, url.pathname.slice(1)));
  return new Response(body, { headers: { "content-type": type, "content-security-policy": CSP, "x-content-type-options": "nosniff" } });
}

/** Every request must come from our own window, never from anything else that might load. */
function checkSender(event: IpcMainInvokeEvent): void {
  const from = event.senderFrame?.url ?? "";
  if (!from.startsWith(`${ORIGIN}/`)) throw new Error("Refused: not from the print program's window.");
}
