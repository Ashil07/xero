export type WebhookAddress = {
  url: string;
  /** Razorpay takes only public addresses, so never one on this computer. */
  reachable: boolean;
};

/** Where Razorpay tells us about a shop's payments. Uses NEXT_PUBLIC_SITE_URL when set, otherwise the address this page was opened on. */
export function webhookAddress(siteUrl: string | undefined, openedOn: string, accountId: string): WebhookAddress | null {
  let site: URL;
  try {
    site = new URL(siteUrl?.trim() || openedOn);
  } catch {
    return null;
  }
  const local = site.hostname === "localhost" || site.hostname.endsWith(".localhost") || /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(site.hostname);
  return { url: `${site.origin}/api/webhooks/razorpay/${accountId}`, reachable: site.protocol === "https:" && site.port === "" && !local };
}
