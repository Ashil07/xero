import "server-only";
import { takesOnlinePayment } from "./payments/accounts";
import { serverDb } from "./server-db";
import { cashProblem, onlineProblem, shopStatus } from "./shop-status";
import { readPrinting } from "./shops";
import { refused } from "./upload-order";

export type PayMethod = "cash" | "online";

/** Stops an order if the shop cannot take this kind of payment right now. */
export async function checkShop(shopId: string, method: PayMethod): Promise<void> {
  const [found, { lastSeen }, account] = await Promise.all([
    serverDb().from("shops").select("opening_hours, cash_enabled, cash_paused").eq("id", shopId).single(),
    readPrinting(shopId),
    takesOnlinePayment(shopId),
  ]);
  if (found.error) throw new Error(`Could not read the shop (${found.error.code}).`);
  const { opening_hours, cash_enabled: enabled, cash_paused: paused } = found.data;
  const { open, online } = shopStatus(opening_hours, lastSeen, new Date());
  const problem = method === "cash" ? cashProblem({ open, enabled, paused }) : onlineProblem({ open, online, account });
  if (problem) throw refused(problem);
}
