/** The same stages and moves as private.order_moves in the database, which is what enforces them. */
export const ORDER_STAGES = [
  "uploaded",
  "awaiting_payment",
  "awaiting_approval",
  "scheduled",
  "queued",
  "printing",
  "printed",
  "failed",
  "unsure",
  "collected",
  "cancelled",
  "expired",
] as const;
export type OrderStage = (typeof ORDER_STAGES)[number];

export const JOB_STAGES = ["queued", "printing", "printed", "failed", "unsure", "cancelled"] as const;
export type JobStage = (typeof JOB_STAGES)[number];

export type RefundStatus = "none" | "requested" | "done" | "failed";

/** Where an order can go next. Use it to decide which buttons to show, never to change a stage. */
export const ORDER_MOVES: Record<OrderStage, readonly OrderStage[]> = {
  uploaded: ["awaiting_payment", "awaiting_approval", "expired"],
  awaiting_payment: ["queued", "scheduled", "awaiting_approval", "expired"],
  awaiting_approval: ["queued", "scheduled", "cancelled", "expired"],
  scheduled: ["queued", "cancelled", "expired"],
  queued: ["printing", "cancelled"],
  printing: ["printed", "failed", "unsure"],
  printed: ["collected", "queued", "expired"],
  failed: ["queued", "cancelled"],
  unsure: ["printed", "queued"],
  collected: [],
  cancelled: [],
  expired: [],
};
