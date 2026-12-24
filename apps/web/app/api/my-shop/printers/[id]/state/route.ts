import { readSave } from "@/lib/save-request";
import { saveMember } from "@/lib/shop-member";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** "Busy" is for photocopying: the printer takes no new job for this long. */
const BUSY_MINUTES = 10;

/**
 * Owner or staff pauses a printer, or marks it busy for 10 minutes. A job already printing carries on:
 * the print program only checks this before it starts the next one. Uses the member's own login.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const save = await readSave(request);
  if (save instanceof Response) return save;
  const who = await saveMember("member");
  if (who instanceof Response) return who;

  const { id } = await params;
  const notFound = Response.json({ error: "This printer is not part of your shop. Reload the page." }, { status: 404 });
  if (!UUID.test(id)) return notFound;
  const body = save.body as { paused?: unknown; busy?: unknown } | null;
  const change: { paused?: boolean; busy_until?: string | null } = {};
  if (typeof body?.paused === "boolean") change.paused = body.paused;
  if (typeof body?.busy === "boolean") change.busy_until = body.busy ? new Date(Date.now() + BUSY_MINUTES * 60_000).toISOString() : null;
  if (Object.keys(change).length === 0) return Response.json({ error: "Choose pause, resume, busy or not busy." }, { status: 400 });

  const { data, error } = await who.db.from("printers").update(change).eq("id", id).eq("shop_id", who.member.shopId).select("paused, busy_until");
  if (error) return Response.json({ error: "Not saved. Check the internet connection and try again." }, { status: 503 });
  if (data.length !== 1) return notFound;
  return Response.json({ saved: true, paused: data[0]!.paused, busyUntil: data[0]!.busy_until });
}
