// Checks the print program's code itself for rules that must never break.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = import.meta.dirname;
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
// The S1 print test is a separate command that a person runs by hand. It is not part of the program.
const program = files(SRC).filter((file) => !file.includes(`${path.sep}print-test${path.sep}`) && !file.endsWith(".test.ts"));
const read = (name: string) => readFileSync(path.join(SRC, name), "utf8");

describe("the print program", () => {
  it("never mentions the database's secret key", () => {
    for (const file of program) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/SUPABASE_SECRET_KEY|service_role|sb_secret_[A-Za-z0-9]/);
    }
  });

  it("prints nothing in step P2: no print code is loaded", () => {
    for (const file of program) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/pdf-to-printer|start_print_job|finish_print_job|Out-Printer|Start-Process.*-Verb\s+Print/i);
    }
  });

  it("opens the window the safe way", () => {
    const main = read("main.ts");
    for (const setting of ["contextIsolation: true", "sandbox: true", "nodeIntegration: false", "webSecurity: true"]) expect(main).toContain(setting);
    expect(main).toContain('loadURL(`${ORIGIN}/index.html`)');
    expect(main).not.toMatch(/loadFile|file:\/\//);
    expect(main).toContain('setWindowOpenHandler(() => ({ action: "deny" }))');
    expect(main).toContain("will-navigate");
    expect(main).toContain("setPermissionRequestHandler");
    expect(main).toContain("checkSender(event)");
  });

  it("gives the window only the status and the pairing code, never raw IPC", () => {
    const preload = read("preload.cjs");
    expect(preload).toContain('exposeInMainWorld("printAgent"');
    expect(preload).not.toMatch(/exposeInMainWorld\([^)]*ipcRenderer\s*\)/);
    expect([...preload.matchAll(/ipcRenderer\.(invoke|on)\("([^"]+)"/g)].map((match) => match[2])).toEqual(["agent:status", "agent:pair", "agent:status"]);
  });

  it("the page allows only its own script and no outside connections", () => {
    expect(read("window/index.html")).toContain("default-src 'none'; script-src 'self'");
    expect(read("window/index.html")).toContain("connect-src 'none'");
    expect(read("window/window.js")).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function/);
  });
});
