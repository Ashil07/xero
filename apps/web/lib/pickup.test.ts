import { describe, expect, it } from "vitest";
import { pickupAdvice, readPickupCode } from "./pickup";

describe("pickup codes", () => {
  it("reads the code as typed, or as printed in the margin", () => {
    expect(readPickupCode("k7p4")).toBe("K7P4");
    expect(readPickupCode(" K7P4 ")).toBe("K7P4");
    expect(readPickupCode("K7P4 · 3/12")).toBe("K7P4");
    expect(readPickupCode("K7-P4")).toBe("K7P4");
  });

  it("refuses what cannot be a code", () => {
    for (const typed of ["", "K7P", "K7P45", "K0P4", "KIP4", 1234, null, "x".repeat(31)]) expect(readPickupCode(typed)).toBeNull();
  });

  it("says what to do", () => {
    expect(pickupAdvice("printed", "none")).toContain("press Collected");
    expect(pickupAdvice("collected", "none")).toBe("Already collected.");
    expect(pickupAdvice("printing", "none")).toContain("Still printing");
    expect(pickupAdvice("scheduled", "none")).toContain("Customer is here: print now");
    expect(pickupAdvice("cancelled", "requested")).toContain("Money is being given back");
    expect(pickupAdvice("collected", "done")).toContain("was given back");
  });
});
