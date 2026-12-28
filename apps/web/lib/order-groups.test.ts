import { expect, it } from "vitest";
import { groupOf, OPEN_STAGES } from "./order-groups";

it("puts each order where the shopkeeper looks for it", () => {
  expect(["awaiting_approval", "scheduled"].map((stage) => groupOf(stage as "scheduled"))).toEqual(["new", "new"]);
  expect(["queued", "printing"].map((stage) => groupOf(stage as "queued"))).toEqual(["printing", "printing"]);
  expect(groupOf("printed")).toBe("ready");
});

it("keeps failed and unsure orders apart, so they are never lost among the others", () => {
  expect(groupOf("failed")).toBe("check");
  expect(groupOf("unsure")).toBe("check");
  expect(OPEN_STAGES).toContain("failed");
  expect(OPEN_STAGES).toContain("unsure");
});
