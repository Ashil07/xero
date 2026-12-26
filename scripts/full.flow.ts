// The full flow through the real local API: pnpm test:flow
import { beforeAll, beforeEach, expect, test } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { printEverything, printNextJobs } from "./agent.ts";
import { loginAs, must, serverClient } from "./local.ts";
import { approveCashOrders, makeFakeOrder, payFakeOrder } from "./orders.ts";
import { SAMPLE_PRINTERS, SAMPLE_SHOP, seed } from "./seed.ts";

let server: SupabaseClient;
let owner: SupabaseClient;
let staff: SupabaseClient;
let pc: SupabaseClient;

beforeAll(async () => {
  await seed();
  server = serverClient();
  [owner, staff, pc] = await Promise.all([loginAs("owner"), loginAs("staff"), loginAs("device")]);
});
beforeEach(async () => {
  must(await pc.rpc("device_heartbeat"));
  await printEverything(pc);
});

const stageOf = async (id: string) => must(await owner.from("orders").select("stage").eq("id", id).single()).stage;
const jobsOf = async (id: string) => must(await owner.from("print_jobs").select("stage, attempts").eq("order_id", id));

test("ten paid orders print once each, in order", async () => {
  const orders = [];
  for (let n = 0; n < 10; n++) orders.push(await makeFakeOrder(server, { method: "online", pages: 1 }));
  expect(orders.every((order) => order.stage === "queued")).toBe(true);

  const printed = await printEverything(pc);
  expect(printed.map((job) => job.order_id)).toEqual(orders.map((order) => order.id));
  for (const { id } of orders) {
    expect(await stageOf(id)).toBe("printed");
    expect(await jobsOf(id)).toEqual([{ stage: "printed", attempts: 1 }]);
  }
});

test("the fake agent leaves the printers of another PC alone", async () => {
  const other = must(await server.from("devices").insert({ shop_id: SAMPLE_SHOP.id, name: "Another PC" }).select("id").single());
  try {
    const printer = { shop_id: SAMPLE_SHOP.id, device_id: other.id, windows_name: "Switched on", can_bw: true, enabled: true };
    must(await server.from("printers").insert(printer).select());
    const order = await makeFakeOrder(server, { method: "online", pages: 1 });
    expect((await printEverything(pc)).map((job) => job.order_id)).toEqual([order.id]);
  } finally {
    await server.from("printers").delete().eq("device_id", other.id);
    await server.from("devices").delete().eq("id", other.id);
  }
});

test("a cash order prints only after approval", async () => {
  const order = await makeFakeOrder(server, { method: "cash", pages: 2 });
  expect(await printEverything(pc)).toEqual([]);
  expect(await stageOf(order.id)).toBe("awaiting_approval");
  await approveCashOrders(staff);
  expect((await printEverything(pc)).map((job) => job.order_id)).toContain(order.id);
  expect(must(await staff.rpc("transition_order", { p_order_id: order.id, p_to: "collected" }))).toBe("collected");
});

test("five confirmations at the same moment queue the order once", async () => {
  const order = must(
    await server
      .from("orders")
      .insert({ shop_id: SAMPLE_SHOP.id, payment_method: "online", settings: {}, sheet_count: 1, total_paise: 200 })
      .select("id")
      .single(),
  );
  const file = { storage_path: `${order.id}/x`, print_ready_path: `${order.id}/y`, sha256: "a".repeat(64), mime_type: "application/pdf" };
  must(await server.from("order_files").insert({ order_id: order.id, ...file }).select());
  must(await server.rpc("transition_order", { p_order_id: order.id, p_to: "awaiting_payment" }));
  const results = await payFakeOrder(server, order.id, 200, 5);
  expect(results.sort()).toEqual([...Array(4).fill("already_confirmed"), "confirmed"]);
  expect(await jobsOf(order.id)).toHaveLength(1);
});

test("asking for the same printer's next job many times at once starts only one", async () => {
  const orders = await Promise.all([1, 2, 3].map(() => makeFakeOrder(server, { method: "online", pages: 1 })));
  const answers = await Promise.all([1, 2, 3, 4, 5].map(() => pc.rpc("start_print_job", { p_printer_id: SAMPLE_PRINTERS.bw })));
  const started = answers.flatMap((answer) => must(answer) as { id: string }[]);
  expect(started).toHaveLength(1);
  must(await pc.rpc("finish_print_job", { p_job_id: started[0]!.id, p_result: "printed" }));
  await printEverything(pc);
  for (const { id } of orders) expect(await jobsOf(id)).toEqual([{ stage: "printed", attempts: 1 }]);
});

test("cancelling while the printer asks for the job never does both", async () => {
  for (let n = 0; n < 5; n++) {
    const order = await makeFakeOrder(server, { method: "online", pages: 1 });
    const [cancel, start] = await Promise.all([
      owner.rpc("transition_order", { p_order_id: order.id, p_to: "cancelled" }),
      pc.rpc("start_print_job", { p_printer_id: SAMPLE_PRINTERS.bw }),
    ]);
    const jobs = must(start) as { id: string }[];
    expect(jobs.length === 1).toBe(cancel.error !== null);
    expect(await stageOf(order.id)).toBe(cancel.error ? "printing" : "cancelled");
    for (const job of jobs) must(await pc.rpc("finish_print_job", { p_job_id: job.id, p_result: "printed" }));
  }
});

test("a crash gives unsure and no reprint until the shopkeeper chooses", async () => {
  const order = await makeFakeOrder(server, { method: "online", pages: 1 });
  await printNextJobs(pc, "unsure");
  expect(await stageOf(order.id)).toBe("unsure");
  expect(await printEverything(pc)).toEqual([]);
  must(await owner.rpc("transition_order", { p_order_id: order.id, p_to: "queued", p_reason: "reprint" }));
  await printEverything(pc);
  expect(await jobsOf(order.id)).toEqual([{ stage: "printed", attempts: 2 }]);
});

test("colour goes only to the colour printer", async () => {
  await makeFakeOrder(server, { method: "online", pages: 3, settings: { colour: { mode: "selected", pages: [2] } } });
  expect((await printEverything(pc)).map((job) => job.printer)).toEqual(["Fake colour"]);
});

test("the shop cannot read customers' files or private links", async () => {
  const order = await makeFakeOrder(server, { method: "cash", pages: 1 });
  expect((await owner.from("orders").select("status_token")).error).not.toBeNull();
  expect((await owner.storage.from("order-files").download(`${order.id}/original.pdf`)).error).not.toBeNull();
  expect((await server.storage.from("order-files").download(`${order.id}/original.pdf`)).error).toBeNull();
});
