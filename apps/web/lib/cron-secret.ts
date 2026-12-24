import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

/**
 * True only for our scheduled calls, which send "Bearer <CRON_SECRET>".
 * The same check as Ashil's /api/cron/payments, kept here so his file is not changed.
 */
export function isCronCall(header: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32) return false;
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(header ?? ""), hash(`Bearer ${secret}`));
}
