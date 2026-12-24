// The PC sends the owner's one-time code to our website and gets its own login back.
import { looksLikeSecretKey } from "./config.ts";

/** Everything the PC keeps after pairing. Only the public database key: never the secret one. */
export type SavedLogin = {
  email: string;
  password: string;
  supabaseUrl: string;
  publishableKey: string;
  shopName: string;
  deviceName: string;
};

export type Paired = { ok: true; login: SavedLogin } | { ok: false; error: string };

export async function pairWithCode(siteUrl: string, code: string, send: typeof fetch = fetch): Promise<Paired> {
  let response: Response;
  try {
    response = await send(`${siteUrl}/api/devices/pair`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { ok: false, error: "Could not reach the website. Check the internet connection, then try the same code again." };
  }
  const answer = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    return { ok: false, error: typeof answer?.error === "string" ? answer.error : "Pairing did not work. Ask the owner for a new code." };
  }
  return readLogin(answer);
}

/** Checks a login from the website or from the saved file. */
export function readLogin(answer: unknown): Paired {
  const row = answer as Record<string, unknown> | null;
  const fields = ["email", "password", "supabaseUrl", "publishableKey", "shopName", "deviceName"] as const;
  if (!row || fields.some((field) => typeof row[field] !== "string") || !row.email || !row.password || !row.publishableKey) {
    return { ok: false, error: "The website's answer could not be read. Ask the owner for a new code." };
  }
  const login = Object.fromEntries(fields.map((field) => [field, row[field]])) as SavedLogin;
  // Should never happen. If it does, the key is not kept and the developer must be told.
  if (looksLikeSecretKey(login.publishableKey)) {
    return { ok: false, error: "The website sent a key this PC must never have, so pairing was stopped. Tell the developer." };
  }
  try {
    const url = new URL(login.supabaseUrl);
    if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("not https");
  } catch {
    return { ok: false, error: "The website sent a database address that is not safe. Tell the developer." };
  }
  return { ok: true, login };
}
