// Writes apps/web/.env.local for the Supabase on this computer, so nobody has to copy keys by hand.
import { writeFileSync } from "node:fs";
import { localKeys } from "./local.ts";

const { url, publishableKey, secretKey } = localKeys();
const lines = [
  `NEXT_PUBLIC_SUPABASE_URL=${url}`,
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${publishableKey}`,
  `SUPABASE_SECRET_KEY=${secretKey}`,
];

try {
  // "wx" refuses to replace a file, which could hold keys that exist nowhere else.
  writeFileSync(new URL("../apps/web/.env.local", import.meta.url), `${lines.join("\n")}\n`, { flag: "wx" });
  console.log("Saved apps/web/.env.local with your local keys.");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  console.log("apps/web/.env.local already exists, so it was not changed.");
}
