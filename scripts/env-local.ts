// Writes apps/web/.env.local for the Supabase on this computer, so nobody has to copy keys by hand.
// Run it again after an update: it only adds what is missing, and never changes what is there.
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { localKeys } from "./local.ts";

const file = new URL("../apps/web/.env.local", import.meta.url);
const { url, publishableKey, secretKey } = localKeys();
const values = {
  NEXT_PUBLIC_SUPABASE_URL: url,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
  SUPABASE_SECRET_KEY: secretKey,
  PAYMENT_KEYS_SECRET: randomBytes(32).toString("base64"),
  CRON_SECRET: randomBytes(32).toString("hex"),
};

const before = existsSync(file) ? readFileSync(file, "utf8") : "";
const missing = Object.entries(values).filter(([name]) => !new RegExp(`^${name}=`, "m").test(before));
if (missing.length > 0) {
  const gap = before && !before.endsWith("\n") ? "\n" : "";
  appendFileSync(file, gap + missing.map(([name, value]) => `${name}=${value}\n`).join(""));
}
console.log(missing.length > 0 ? `Added to apps/web/.env.local: ${missing.map(([name]) => name).join(", ")}` : "apps/web/.env.local already has everything.");
