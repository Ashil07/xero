// Protects the PC's saved login with Windows' own DPAPI, for this Windows user on this PC.
//
// Why not Electron's safeStorage: it keeps its key in a settings file that is written to disk only now and
// then. A crash or power cut soon after pairing lost that key, and with it the login, so the PC had to be
// paired again. DPAPI keeps nothing of its own, so there is nothing that can be lost.
//
// The scripts are fixed. The login goes in through standard input, never on the command line, where other
// programs on the PC could see it. It goes in and out as base64, so no letter is changed on the way.
import { execFile } from "node:child_process";
import type { Cipher } from "./saved-login.ts";

const PROTECT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
$out = [Security.Cryptography.ProtectedData]::Protect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($out))
`;

const UNPROTECT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
$out = [Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($out))
`;

function runScript(script: string, input: string): Promise<string> {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  return new Promise((resolve, reject) => {
    const child = execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      { timeout: 30_000, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout) => (error ? reject(new Error("Windows could not protect or read the saved login.")) : resolve(stdout.trim())),
    );
    child.stdin?.end(input);
  });
}

export const windowsCipher: Cipher = {
  available: async () => process.platform === "win32",
  encrypt: async (text) => Buffer.from(await runScript(PROTECT, Buffer.from(text, "utf8").toString("base64")), "base64"),
  decrypt: async (data) => Buffer.from(await runScript(UNPROTECT, data.toString("base64")), "base64").toString("utf8"),
};
