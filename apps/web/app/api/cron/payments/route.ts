import { createHash, timingSafeEqual } from "node:crypto";
import { checkAll } from "@/lib/payments/check-all";

export const maxDuration = 60;

/** Runs every 5 minutes. Safe to run twice, or at the same time as a webhook. */
export async function POST(request: Request) {
  if (!isAllowed(request.headers.get("authorization"))) return Response.json({ message: "Not allowed." }, { status: 401 });
  try {
    return Response.json(await checkAll());
  } catch (error) {
    console.error("Payment check failed:", error instanceof Error ? error.message : "unknown error");
    return Response.json({ message: "The check failed." }, { status: 500 });
  }
}

function isAllowed(header: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32) return false;
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(header ?? ""), hash(`Bearer ${secret}`));
}
