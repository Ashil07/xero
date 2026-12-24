import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pairWithCode, type SavedLogin } from "./pairing.ts";
import { forgetLogin, loadLogin, saveLogin, type Cipher } from "./saved-login.ts";

const LOGIN: SavedLogin = {
  email: "pc-1@devices.invalid",
  password: "long-random-password",
  supabaseUrl: "http://127.0.0.1:54321",
  publishableKey: "sb_publishable_abc",
  shopName: "Sample Shop",
  deviceName: "Counter PC",
};

const answer = (status: number, body: unknown): typeof fetch => async () => new Response(JSON.stringify(body), { status });

describe("pairing with a code", () => {
  it("sends the code to the website and keeps the login it gets back", async () => {
    let sent: { url: string; body: unknown } | undefined;
    const send: typeof fetch = async (url, init) => {
      sent = { url: String(url), body: JSON.parse(String(init?.body)) };
      return new Response(JSON.stringify(LOGIN), { status: 200 });
    };
    expect(await pairWithCode("http://localhost:3000", "7KQ4-M9TX", send)).toEqual({ ok: true, login: LOGIN });
    expect(sent).toEqual({ url: "http://localhost:3000/api/devices/pair", body: { code: "7KQ4-M9TX" } });
  });

  it("shows the website's message for a wrong code", async () => {
    const result = await pairWithCode("http://localhost:3000", "AAAA-AAAA", answer(400, { error: "This code does not work." }));
    expect(result).toEqual({ ok: false, error: "This code does not work." });
  });

  it("says what to do when there is no internet", async () => {
    const offline: typeof fetch = async () => {
      throw new TypeError("fetch failed");
    };
    const result = await pairWithCode("http://localhost:3000", "7KQ4-M9TX", offline);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toContain("try the same code again");
  });

  it("refuses to keep a secret key, even if the website sends one", async () => {
    const result = await pairWithCode("http://localhost:3000", "7KQ4-M9TX", answer(200, { ...LOGIN, publishableKey: "sb_secret_oops" }));
    expect(result.ok).toBe(false);
  });

  it("refuses a database address that is not safe", async () => {
    const result = await pairWithCode("http://localhost:3000", "7KQ4-M9TX", answer(200, { ...LOGIN, supabaseUrl: "http://db.example.com" }));
    expect(result.ok).toBe(false);
  });

  it("refuses an answer with something missing", async () => {
    const noPassword: Partial<SavedLogin> = { ...LOGIN };
    delete noPassword.password;
    expect((await pairWithCode("http://localhost:3000", "7KQ4-M9TX", answer(200, noPassword))).ok).toBe(false);
  });
});

describe("the saved login", () => {
  // Pretend encryption: reverses the bytes, so the file is never the plain login.
  const cipher = (available = true): Cipher => ({
    available: async () => available,
    encrypt: async (text) => Buffer.from(text).reverse(),
    decrypt: async (data) => Buffer.from(data).reverse().toString(),
  });
  let folder: string;
  let file: string;
  beforeEach(async () => {
    folder = await mkdtemp(path.join(tmpdir(), "print-agent-"));
    file = path.join(folder, "login.bin");
  });
  afterEach(() => rm(folder, { recursive: true, force: true }));

  it("is saved encrypted and read back", async () => {
    await saveLogin(file, LOGIN, cipher());
    expect((await readFile(file)).toString()).not.toContain("long-random-password");
    expect(await loadLogin(file, cipher())).toEqual(LOGIN);
  });

  it("is never saved when Windows cannot protect it", async () => {
    await expect(saveLogin(file, LOGIN, cipher(false))).rejects.toThrow("not saved");
    expect(await loadLogin(file, cipher())).toBe("none");
  });

  it("says when there is none, or when it cannot be read", async () => {
    expect(await loadLogin(file, cipher())).toBe("none");
    await writeFile(file, "damaged");
    expect(await loadLogin(file, cipher())).toBe("unreadable");
  });

  it("can be forgotten", async () => {
    await saveLogin(file, LOGIN, cipher());
    await forgetLogin(file);
    expect(await loadLogin(file, cipher())).toBe("none");
  });
});
