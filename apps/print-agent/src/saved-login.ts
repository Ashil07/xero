// Keeps the PC's login in a file that only Windows can unlock, for this Windows user on this PC.
// The encryption is passed in (Electron's safeStorage in the real program), so this file is easy to test.
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { readLogin, type SavedLogin } from "./pairing.ts";

export type Cipher = {
  /** False if Windows cannot protect the file. The login is then not saved at all. */
  available(): Promise<boolean>;
  encrypt(text: string): Promise<Buffer>;
  decrypt(data: Buffer): Promise<string>;
};

export async function saveLogin(file: string, login: SavedLogin, cipher: Cipher): Promise<void> {
  if (!(await cipher.available())) {
    throw new Error("Windows could not protect the login, so it was not saved. Restart the PC and pair again.");
  }
  const data = await cipher.encrypt(JSON.stringify(login));
  // Write to a new file first, so a power cut never leaves half a login behind.
  await writeFile(`${file}.new`, data);
  await rename(`${file}.new`, file);
}

/** The saved login, "none" if this PC was never paired, or "unreadable" if the file is damaged or from another Windows user. */
export async function loadLogin(file: string, cipher: Cipher): Promise<SavedLogin | "none" | "unreadable"> {
  let data: Buffer;
  try {
    data = await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "none";
    return "unreadable";
  }
  try {
    const login = readLogin(JSON.parse(await cipher.decrypt(data)));
    return login.ok ? login.login : "unreadable";
  } catch {
    return "unreadable";
  }
}

export async function forgetLogin(file: string): Promise<void> {
  await rm(file, { force: true });
  await rm(`${file}.new`, { force: true });
}
