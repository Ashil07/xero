// What a shopkeeper can do with an order on the dashboard. No database here, so it is easy to test.
// The database checks every move again (transition_order and reprint_order). This only decides which
// buttons to show and reads what the page sends.
import type { OrderSettings, OrderStage } from "@print-shop/shared";
import { layoutSides } from "./layout";
import { readPickupCode } from "./pickup";

export const ORDER_ACTIONS = ["approve", "reject", "print-now", "cancel", "reprint", "mark-printed", "refund", "collect"] as const;
export type OrderAction = (typeof ORDER_ACTIONS)[number];

/**
 * The buttons for an order in this stage. A printing order has none: a job at the printer is never interrupted.
 * Only the owner may give money back for a printed order. Orders not printed yet are cancelled instead,
 * which gives the money back by itself.
 */
export function actionsFor(stage: OrderStage, who: { owner: boolean; paid: boolean } = { owner: false, paid: false }): OrderAction[] {
  if (stage === "printed" && who.owner && who.paid) return ["reprint", "refund"];
  switch (stage) {
    case "awaiting_approval":
      return ["approve", "reject"];
    case "scheduled":
      return ["print-now", "cancel"];
    case "queued":
      return ["cancel"];
    case "printed":
      return ["reprint"];
    case "failed":
      return ["reprint", "cancel"];
    case "unsure":
      return ["mark-printed", "reprint"];
    default:
      return [];
  }
}

/** Rare or costly actions go under "More", so nobody presses them by mistake. A failed print shows Reprint at once. */
export function underMore(action: OrderAction, stage: OrderStage): boolean {
  return action === "cancel" || action === "refund" || (action === "reprint" && stage === "printed");
}

/** The stage each simple action moves to. Reprint and refund go through their own functions instead. */
export const TARGET: Record<Exclude<OrderAction, "reprint" | "refund" | "collect">, OrderStage> = {
  approve: "queued",
  reject: "cancelled",
  "print-now": "queued",
  cancel: "cancelled",
  "mark-printed": "printed",
};

export type ActionRequest = { action: OrderAction; copy: number | null; side: number | null; reason: string | null; code: string | null };

export function readAction(body: unknown): { ok: true; value: ActionRequest } | { ok: false; error: string } {
  const row = body as { action?: unknown; copy?: unknown; side?: unknown; reason?: unknown; code?: unknown } | null;
  if (!row || !ORDER_ACTIONS.includes(row.action as OrderAction)) return { ok: false, error: "This action could not be read. Reload the page and try again." };
  const whole = (value: unknown) => (value === undefined || value === null ? null : Number.isInteger(value) ? (value as number) : NaN);
  const copy = whole(row.copy);
  const side = whole(row.side);
  if (Number.isNaN(copy) || Number.isNaN(side)) return { ok: false, error: "Type the copy and side as whole numbers." };
  if (row.action !== "reprint" && (copy !== null || side !== null)) return { ok: false, error: "Only a reprint takes a copy and side." };
  if ((copy === null) !== (side === null)) return { ok: false, error: "Give both the copy and the side to reprint from, or neither." };
  if (row.reason !== undefined && row.reason !== null && (typeof row.reason !== "string" || row.reason.length > 200)) {
    return { ok: false, error: "Keep the reason under 200 letters." };
  }
  if (row.action !== "refund" && row.reason) return { ok: false, error: "Only a refund takes a reason." };
  const reason = typeof row.reason === "string" && row.reason.trim() ? row.reason.trim() : null;
  // Collecting needs the code the customer showed, so papers are only handed over against it.
  const code = row.action === "collect" ? readPickupCode(row.code) : null;
  if (row.action === "collect" && !code) return { ok: false, error: "Type the customer's pickup code first." };
  if (row.action !== "collect" && row.code !== undefined) return { ok: false, error: "Only collecting takes a pickup code." };
  return { ok: true, value: { action: row.action as OrderAction, copy, side, reason, code } };
}

/** How many printed sides one copy has: the last number in the margin code, like the 12 in "K7P4 · 3/12". */
export function sidesPerCopy(settings: OrderSettings, pageCount: number): number {
  return layoutSides(settings, a4Pages(pageCount)).length;
}

/**
 * The sheet to reprint from, counted across all copies, for side `side` of copy `copy`.
 * Sides are numbered as in the margin code: printed sides of one copy, blank backs not counted.
 * Whole sheets only, so on both sides the sheet holding that side is printed again from its front.
 */
export function sheetForSide(
  settings: OrderSettings,
  pageCount: number,
  sheetCount: number,
  copy: number,
  side: number,
): { ok: true; sheet: number } | { ok: false; error: string } {
  const sides = layoutSides(settings, a4Pages(pageCount));
  const perCopy = sheetCount / settings.copies;
  if (!Number.isInteger(perCopy) || sides.length === 0 || sides.at(-1)!.sheet !== perCopy) {
    return { ok: false, error: "This order's sheets could not be worked out. Reprint the whole order instead." };
  }
  if (copy < 1 || copy > settings.copies) return { ok: false, error: `This order has ${settings.copies === 1 ? "1 copy" : `copies 1 to ${settings.copies}`}.` };
  if (side < 1 || side > sides.length) return { ok: false, error: `Each copy has sides 1 to ${sides.length}.` };
  return { ok: true, sheet: (copy - 1) * perCopy + sides[side - 1]!.sheet };
}

// Only the number of pages matters for which side goes on which sheet, so every page can be taken as A4.
function a4Pages(count: number) {
  return Array.from({ length: count }, () => ({ width: 595.28, height: 841.89 }));
}
