import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// Encrypts each shop's payment keys, so a copy of the database alone cannot be used to take money.
// The server key is 32 random bytes in PAYMENT_KEYS_SECRET, and is never in the database.

/** belongsTo ties the text to one shop and field, so a saved value cannot be moved to another. */
export function encrypt(text: string, belongsTo: string, key = serverKey()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(belongsTo));
  const sealed = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), sealed].map((part) => (typeof part === "string" ? part : part.toString("base64url"))).join(".");
}

export function decrypt(saved: string, belongsTo: string, key = serverKey()): string {
  const [version, iv, tag, sealed] = saved.split(".");
  if (version !== "v1" || !iv || !tag || sealed === undefined) throw new Error("A saved payment key has an unknown format.");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"), { authTagLength: 16 })
      .setAAD(Buffer.from(belongsTo))
      .setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(sealed, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("A saved payment key could not be opened. Was PAYMENT_KEYS_SECRET changed?");
  }
}

function serverKey(): Buffer {
  const key = Buffer.from(process.env.PAYMENT_KEYS_SECRET ?? "", "base64");
  if (key.length !== 32) throw new Error("PAYMENT_KEYS_SECRET is missing or not 32 bytes. See .env.example.");
  return key;
}

/** The names that go with each saved key. */
export const keyName = (shopId: string, field: "key_id" | "key_secret" | "webhook_secret") => `razorpay:${shopId}:${field}`;
