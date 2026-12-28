// The groups on the dashboard, in the order work moves across the counter. No database here, so it is easy to test.
import type { OrderStage } from "@print-shop/shared";

/** Orders the shop needs to see. Finished orders are found by their pickup code instead. */
export const OPEN_STAGES = ["awaiting_approval", "scheduled", "queued", "printing", "failed", "unsure"] as const satisfies readonly OrderStage[];
export type ShownStage = (typeof OPEN_STAGES)[number] | "printed";
export type OrderGroup = "new" | "check" | "printing" | "ready";

export function groupOf(stage: ShownStage): OrderGroup {
  switch (stage) {
    case "awaiting_approval":
      return "new";
    case "failed":
    case "unsure":
      return "check";
    case "scheduled":
    case "queued":
    case "printing":
      return "printing";
    case "printed":
      return "ready";
  }
}
