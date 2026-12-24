import { describe, expect, it } from "vitest";
import { windowsCipher } from "./windows-protect.ts";

// Uses the real Windows DPAPI, so it runs only on Windows.
describe.runIf(process.platform === "win32")("protecting the saved login with Windows", () => {
  it("gives back exactly what was protected, and the protected bytes do not show it", async () => {
    const login = JSON.stringify({ email: "pc-1@devices.invalid", password: "long-random-password ✓ ₹" });
    const protectedBytes = await windowsCipher.encrypt(login);
    expect(protectedBytes.toString("latin1")).not.toContain("long-random-password");
    expect(protectedBytes.length).toBeGreaterThan(login.length);
    expect(await windowsCipher.decrypt(protectedBytes)).toBe(login);
  }, 30_000);

  it("refuses bytes that were not protected by this Windows user", async () => {
    await expect(windowsCipher.decrypt(Buffer.from("not protected at all"))).rejects.toThrow();
  }, 30_000);
});
