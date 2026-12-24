import { describe, expect, it } from "vitest";
import { hashPairingCode, newPairingCode, readDeviceName, readPairingCode } from "./pairing";

describe("pairing codes", () => {
  it("makes codes like 7KQ4-M9TX, with no letters that look alike", () => {
    for (let i = 0; i < 200; i++) {
      const code = newPairingCode();
      expect(code).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
      expect(readPairingCode(code)).toBe(code.replace("-", ""));
    }
  });

  it("makes a different code each time", () => {
    const codes = new Set(Array.from({ length: 200 }, newPairingCode));
    expect(codes.size).toBe(200);
  });

  it("accepts the code typed with spaces, without the dash or in small letters", () => {
    expect(readPairingCode("7kq4 m9tx")).toBe("7KQ4M9TX");
    expect(readPairingCode(" 7KQ4M9TX ")).toBe("7KQ4M9TX");
    expect(readPairingCode("7KQ4-M9TX")).toBe("7KQ4M9TX");
  });

  it("refuses anything that cannot be a code", () => {
    for (const typed of ["", "7KQ4", "7KQ4-M9TX-AAAA", "0KQ4-M9TX", "IKQ4-M9TX", "7KQ4_M9TX", 12345678, null, undefined, {}, "A".repeat(41)]) {
      expect(readPairingCode(typed)).toBeNull();
    }
  });

  it("saves a hash, never the code, and the same code always gives the same hash", () => {
    const hash = hashPairingCode("7KQ4M9TX");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("7KQ4");
    expect(hashPairingCode("7KQ4M9TX")).toBe(hash);
    expect(hashPairingCode("7KQ4M9TA")).not.toBe(hash);
  });
});

describe("PC names", () => {
  it("uses Shop PC when no name is given", () => {
    expect(readDeviceName(undefined)).toEqual({ ok: true, name: "Shop PC" });
    expect(readDeviceName("   ")).toEqual({ ok: true, name: "Shop PC" });
  });

  it("tidies spaces", () => {
    expect(readDeviceName("  Counter   PC ")).toEqual({ ok: true, name: "Counter PC" });
  });

  it("refuses a name that is too long or not text", () => {
    expect(readDeviceName("x".repeat(101)).ok).toBe(false);
    expect(readDeviceName(42).ok).toBe(false);
  });
});
