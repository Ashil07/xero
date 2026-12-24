/**
 * The app's web address is not decided yet, and the wall QR depends on it (see "Still open" in the guide).
 * Set this to true only once the domain is final. Until then the poster page says not to print posters.
 */
export const DOMAIN_IS_FINAL = false;

/**
 * The address in the QR code: <site>/s/<slug>.
 * Uses NEXT_PUBLIC_SITE_URL when set, otherwise the address this page was opened on.
 */
export function shopPageUrl(siteUrl: string | undefined, openedOn: string, slug: string): string | null {
  const base = siteUrl?.trim() || openedOn;
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!/^[a-z0-9-]{3,50}$/.test(slug)) return null;
  return `${url.origin}/s/${slug}`;
}
