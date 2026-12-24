// Makes orders the way the customer side will, so the shop side can be built without it.
import { createHash, randomUUID } from "node:crypto";
import { planSheets, totalPaise, type OrderSettings, type Rate } from "@print-shop/shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { must } from "./local.ts";
import { SAMPLE_SHOP } from "./seed.ts";

export type FakeOrder = { id: string; orderNumber: number; pickupCode: string; stage: string; totalPaise: number };
export type FakeOrderOptions = { method: "cash" | "online"; pages: number; settings?: Partial<OrderSettings> };

/** A cash order ends in awaiting_approval. An online order is paid and ends in queued. */
export async function makeFakeOrder(server: SupabaseClient, options: FakeOrderOptions): Promise<FakeOrder> {
  const order = await makeUnpaidOrder(server, options);
  if (options.method === "online") await payFakeOrder(server, order.id, order.totalPaise);
  const { stage } = must(await server.from("orders").select("stage").eq("id", order.id).single());
  return { ...order, stage };
}

async function makeUnpaidOrder(server: SupabaseClient, { method, pages, settings: changes }: FakeOrderOptions) {
  const settings: OrderSettings = {
    pagesPerSide: 1,
    rotate: 0,
    pageRange: "",
    copies: 1,
    sides: "single",
    oneSidePages: [],
    colour: { mode: "bw" },
    marginCode: true,
    ...changes,
  };
  const shop = must(await server.from("shops").select("mixed_file_mode").eq("id", SAMPLE_SHOP.id).single());
  const rateRows = must(await server.from("rates").select("kind, sides, price_paise").eq("shop_id", SAMPLE_SHOP.id));
  const rates = rateRows.map((row) => ({ kind: row.kind, sides: row.sides, pricePaise: row.price_paise }) as Rate);
  const plan = planSheets(settings, pages);
  const total = totalPaise(plan, shop.mixed_file_mode, rates);

  const order = must(
    await server
      .from("orders")
      .insert({
        shop_id: SAMPLE_SHOP.id,
        payment_method: method,
        settings,
        mixed_file_mode: shop.mixed_file_mode,
        double_sided: settings.sides === "double",
        margin_code: settings.marginCode,
        sheet_count: plan.sheetCount,
        colour_sheets: plan.colourSheets,
        total_paise: total,
      })
      .select("id, order_number, pickup_code")
      .single(),
  );

  const pdf = await makePdf(order.pickup_code, pages);
  const path = `${order.id}/original.pdf`;
  const printReadyPath = `${order.id}/print-ready.pdf`;
  // The real print-ready file will have the layout and margin code applied. Here both are the same.
  for (const name of [path, printReadyPath]) {
    must(await server.storage.from("order-files").upload(name, pdf, { contentType: "application/pdf" }));
  }
  must(
    await server
      .from("order_files")
      .insert({
        order_id: order.id,
        storage_path: path,
        print_ready_path: printReadyPath,
        mime_type: "application/pdf",
        page_count: pages,
        sha256: createHash("sha256").update(pdf).digest("hex"),
      })
      .select(),
  );
  const next = method === "online" ? "awaiting_payment" : "awaiting_approval";
  must(await server.rpc("transition_order", { p_order_id: order.id, p_to: next }));
  return { id: order.id as string, orderNumber: order.order_number as number, pickupCode: order.pickup_code as string, totalPaise: total };
}

/** Pays without Razorpay. Sends the confirmation more than once at the same time, as webhooks can. */
export async function payFakeOrder(server: SupabaseClient, orderId: string, amountPaise: number, times = 1): Promise<string[]> {
  const providerOrderId = `fake_order_${randomUUID()}`;
  const paymentId = `fake_pay_${randomUUID()}`;
  must(
    await server
      .from("payments")
      .insert({ order_id: orderId, provider: "razorpay", provider_order_id: providerOrderId, amount_paise: amountPaise })
      .select(),
  );
  const confirm = async (n: number) =>
    must(
      await server.rpc("confirm_payment", {
        p_provider: "razorpay",
        p_provider_order_id: providerOrderId,
        p_provider_payment_id: paymentId,
        p_amount_paise: amountPaise,
        p_event_id: `fake_event_${paymentId}_${n}`,
        p_event_type: "payment.captured",
      }),
    ) as string;
  return Promise.all(Array.from({ length: times }, (_, n) => confirm(n)));
}

/** Approves every cash order that is waiting, as a shopkeeper. */
export async function approveCashOrders(shopkeeper: SupabaseClient): Promise<number> {
  const waiting = must(await shopkeeper.from("orders").select("id").eq("stage", "awaiting_approval").order("order_number"));
  for (const { id } of waiting) must(await shopkeeper.rpc("transition_order", { p_order_id: id, p_to: "queued", p_reason: "fake approval" }));
  return waiting.length;
}

async function makePdf(pickupCode: string, pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let page = 1; page <= pages; page++) {
    const sheet = doc.addPage([595, 842]);
    sheet.drawText(`Fake order, page ${page} of ${pages}`, { x: 60, y: 760, size: 24, font });
    sheet.drawText(`${pickupCode} - ${page}/${pages}`, { x: 60, y: 24, size: 8, font });
  }
  return Buffer.from(await doc.save());
}
