// Where the print program finds our website. It needs nothing else: pairing gives it the rest.
// The PC must never hold the database's secret key, so anything that looks like one is refused.

/**
 * The website address built into the installed program. Set in step J3, when the real address is known.
 * Until then the installed program refuses to start, rather than guess an address.
 */
export const INSTALLED_SITE_URL = "";

export type SiteCheck = { ok: true; url: string } | { ok: false; error: string };

/** The website to pair with. A developer's copy may use PRINT_AGENT_SITE_URL; the installed copy never reads it. */
export function siteUrl(env: Record<string, string | undefined>, isPackaged: boolean): SiteCheck {
  const typed = isPackaged ? INSTALLED_SITE_URL : (env.PRINT_AGENT_SITE_URL ?? "http://localhost:3000");
  if (!typed) return { ok: false, error: "This copy of the print program has no website address yet. Ask the developer for a new copy." };
  let url: URL;
  try {
    url = new URL(typed);
  } catch {
    return { ok: false, error: `The website address "${typed}" is not valid.` };
  }
  if (url.protocol !== "https:" && !isLocalSite(url.href)) {
    return { ok: false, error: "The website address must start with https://, so nobody can read the login on the way." };
  }
  return { ok: true, url: url.origin };
}

/** True for a website on this same computer, used only while building the app. */
export function isLocalSite(url: string): boolean {
  try {
    const { hostname, protocol } = new URL(url);
    return (protocol === "http:" || protocol === "https:") && ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  } catch {
    return false;
  }
}

/**
 * True if a key is the database's secret key rather than its public one.
 * New secret keys have a "secret" prefix. Old-style keys are tokens whose role is anything but anon.
 */
export function looksLikeSecretKey(key: string): boolean {
  if (key.startsWith("sb_secret_")) return true;
  const parts = key.split(".");
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as { role?: unknown };
    return payload.role !== "anon";
  } catch {
    return true;
  }
}
