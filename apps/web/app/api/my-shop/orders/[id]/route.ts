import type { OrderSettings } from "@print-shop/shared";
import { deleteOrderFolder } from "@/lib/file-cleanup";
import { readAction, sheetForSide, TARGET } from "@/lib/order-actions";
import { readSave } from "@/lib/save-request";
import { saveMember } from "@/lib/shop-member";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const noStore = { "cache-control": "no-store" };
const NO_FILES = "This order's files were deleted at closing time the next day, so it cannot be printed again. Deal with it another way, such as giving the money back.";
const answer = (status: number, error: string) => Response.json({ error }, { status, headers: noStore });

/**
 * A shop member acts on one order: approve, reject, print now, cancel, reprint (from a page) or mark printed.
 * Every move goes through the database's own functions as the signed-in member, so the database checks the
 * stage, the shop and the payment again. A printing order cannot be touched.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const save = await readSave(request);
  if (save instanceof Response) return save;
  const who = await saveMember("member");
  if (who instanceof Response) return who;

  const { id } = await params;
  if (!UUID.test(id)) return answer(404, "This order is not part of your shop. Reload the page.");
  const action = readAction(save.body);
  if (!action.ok) return answer(400, action.error);
  const { action: what, copy, side, reason, code } = action.value;

  let result;
  if (what === "reprint") {
    // Files of a failed or unsure order are deleted at closing time the next day. Then there is nothing to print.
    const { data: kept, error: keptError } = await who.db.from("order_files").select("id").eq("order_id", id).is("deleted_at", null).limit(1);
    if (keptError) return answer(503, "Could not read the order. Check the internet connection and try again.");
    if (kept.length === 0) return answer(409, NO_FILES);
    let fromSheet: number | null = null;
    if (copy !== null && side !== null) {
      const { data: order, error } = await who.db.from("orders").select("settings, sheet_count").eq("id", id).maybeSingle();
      if (error) return answer(503, "Could not read the order. Check the internet connection and try again.");
      if (!order) return answer(404, "This order is not part of your shop. Reload the page.");
      const { data: files } = await who.db.from("order_files").select("page_count").eq("order_id", id).is("deleted_at", null);
      const pageCount = (files ?? []).reduce((sum, file) => sum + (file.page_count ?? 0), 0);
      const raw = order.settings as OrderSettings;
      const settings: OrderSettings = { ...raw, oneSidePages: raw.oneSidePages ?? [] };
      const found = sheetForSide(settings, pageCount, order.sheet_count, copy, side);
      if (!found.ok) return answer(400, found.error);
      fromSheet = found.sheet;
    }
    result = await who.db.rpc("reprint_order", { p_order_id: id, p_from_sheet: fromSheet });
  } else if (what === "collect") {
    // The papers go only to someone with the order's code.
    const { data: order, error } = await who.db.from("orders").select("pickup_code").eq("id", id).maybeSingle();
    if (error) return answer(503, "Could not read the order. Check the internet connection and try again.");
    if (!order) return answer(404, "This order is not part of your shop. Reload the page.");
    if (order.pickup_code !== code) return answer(400, "This is not the order's pickup code. Check it with the customer.");
    result = await who.db.rpc("transition_order", { p_order_id: id, p_to: "collected" });
    if (!result.error) {
      // Papers collected: the customer's files go at once. If this fails, the 15-minute cleanup deletes them.
      await deleteOrderFolder(id).catch(() => undefined);
    }
  } else if (what === "refund") {
    // Only the owner: refund_order checks this again. Our server then sends the money back through Razorpay.
    result = await who.db.rpc("refund_order", { p_order_id: id, p_reason: reason });
  } else {
    result = await who.db.rpc("transition_order", { p_order_id: id, p_to: TARGET[what] });
  }

  if (result.error) {
    if (result.error.code === "P0002") return answer(404, "This order is not part of your shop. Reload the page.");
    if (result.error.code === "42501") return answer(403, "Only the shop owner can give money back for a printed order.");
    if (result.error.code === "23514") return answer(409, "This order has changed meanwhile, so nothing was done. Reload the page and look again.");
    if (result.error.code === "22023") return answer(400, "That sheet is not part of the order.");
    return answer(503, "Not done. Check the internet connection, reload the page and try again.");
  }
  return Response.json({ done: true, stage: result.data }, { headers: noStore });
}
