// One-time codes that pair a shop's PC. No database here, so it is easy to test.
import { createHash, randomInt } from "node:crypto";

/** How long a new code works. */
export const PAIRING_MINUTES = 10;

// No 0, O, 1, I or L, so a code read aloud or typed by hand is not mistaken.
const LETTERS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const LENGTH = 8;

/** A new random code, shown like "7KQ4-M9TX". */
export function newPairingCode(): string {
  let code = "";
  for (let i = 0; i < LENGTH; i++) code += LETTERS[randomInt(LETTERS.length)];
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** Turns what was typed into the code, ignoring spaces, dashes and small letters. Null if it cannot be a code. */
export function readPairingCode(typed: unknown): string | null {
  if (typeof typed !== "string" || typed.length > 40) return null;
  const code = typed.toUpperCase().replace(/[\s-]/g, "");
  if (code.length !== LENGTH || [...code].some((letter) => !LETTERS.includes(letter))) return null;
  return code;
}

/** Only this is saved, so someone who reads the database cannot pair a PC with it. Takes a code from readPairingCode. */
export function hashPairingCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

export type NameCheck = { ok: true; name: string } | { ok: false; error: string };

/** The name the owner gives the PC, such as "Counter PC". */
export function readDeviceName(typed: unknown): NameCheck {
  if (typed === undefined || typed === null || typed === "") return { ok: true, name: "Shop PC" };
  if (typeof typed !== "string") return { ok: false, error: "Type a name for the PC." };
  const name = typed.trim().replace(/\s+/g, " ");
  if (name.length === 0) return { ok: true, name: "Shop PC" };
  if (name.length > 100) return { ok: false, error: "Use a shorter name for the PC, up to 100 letters." };
  return { ok: true, name };
}

/** One message for a wrong, used or expired code, so a guesser learns nothing about which it was. */
export const CODE_REFUSED = "This code does not work. It may be mistyped, used already or more than 10 minutes old. Ask the owner for a new code on the dashboard.";
