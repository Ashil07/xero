// --online --no-code: paid, but nothing is printed on the papers, so it waits until the shop accepts it.
// pnpm fake:order [--online] [--count 10] [--pages 3] [--copies 1] [--colour | --mixed] [--double] [--no-code]
// pnpm fake:approve   approves every waiting cash order
import { parseArgs } from "node:util";
import type { OrderSettings } from "@print-shop/shared";
import { loginAs, serverClient } from "./local.ts";
import { approveCashOrders, makeFakeOrder } from "./orders.ts";

const { values: args } = parseArgs({
  options: {
    approve: { type: "boolean" },
    online: { type: "boolean" },
    count: { type: "string", default: "1" },
    pages: { type: "string", default: "3" },
    copies: { type: "string", default: "1" },
    colour: { type: "boolean" },
    mixed: { type: "boolean" },
    double: { type: "boolean" },
    "no-code": { type: "boolean" },
  },
});

function wholeNumber(name: "count" | "pages" | "copies", max: number): number {
  const value = Number(args[name]);
  if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`--${name} must be between 1 and ${max}`);
  return value;
}

if (args.approve) {
  console.log(`Approved ${await approveCashOrders(await loginAs("owner"))} cash orders.`);
} else {
  const colour: OrderSettings["colour"] = args.colour
    ? { mode: "colour" }
    : args.mixed
      ? { mode: "selected", pages: [1] }
      : { mode: "bw" };
  const server = serverClient();
  for (let n = 0; n < wholeNumber("count", 100); n++) {
    const order = await makeFakeOrder(server, {
      method: args.online ? "online" : "cash",
      pages: wholeNumber("pages", 200),
      settings: {
        colour,
        copies: wholeNumber("copies", 100),
        sides: args.double ? "double" : "single",
        marginCode: !args["no-code"],
      },
    });
    console.log(`#${order.orderNumber}  ${order.pickupCode}  Rs ${(order.totalPaise / 100).toFixed(2)}  ${order.stage}`);
  }
}
