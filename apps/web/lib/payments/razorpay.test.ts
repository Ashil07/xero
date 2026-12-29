import { createHmac, randomBytes } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import { RefusedError } from "./provider";
import { Razorpay, razorpayUrl } from "./razorpay";
import { decrypt, encrypt, keyName } from "./secrets";

const keys = { keyId: "rzp_test_a", keySecret: "secret", webhookSecret: "hook" };
const razorpay = new Razorpay(keys, "http://localhost:1");
afterEach(() => vi.unstubAllGlobals());

const entity = { id: "pay_1", order_id: "order_1", amount: 600, currency: "INR", status: "captured" };
function read(changes: object, { secret = "hook", event = "payment.captured", tamper = "" } = {}) {
  const body = JSON.stringify({ event, payload: { payment: { entity: { ...entity, ...changes } } } });
  const signature = createHmac("sha256", secret).update(body).digest("hex");
  return razorpay.readEvent(Buffer.from(body + tamper), new Headers({ "x-razorpay-signature": signature, "x-razorpay-event-id": "evt_1" }));
}

test("a webhook counts only with the right signature", () => {
  const good = { id: "evt_1", type: "payment.captured", providerOrderId: "order_1", paymentId: "pay_1", amountPaise: 600 };
  expect(read({})).toEqual(good);
  expect(read({}, { event: "order.paid" })).toEqual({ ...good, type: "order.paid" });
  expect(read({}, { secret: "other" })).toBe("forged");
  expect(read({}, { tamper: " " })).toBe("forged");
  for (const signature of ["", "zz", "0".repeat(64)]) {
    expect(razorpay.readEvent(Buffer.from("{}"), new Headers({ "x-razorpay-signature": signature }))).toBe("forged");
  }
  expect(razorpay.readEvent(Buffer.from("{}"), new Headers())).toBe("forged");
});

test("only a captured payment in rupees counts as paid", () => {
  expect(read({ status: "authorized" })).toBeNull();
  expect(read({ currency: "USD" })).toBeNull();
  expect(read({ amount: 6.5 })).toBeNull();
  expect(read({ order_id: null })).toBeNull();
  expect(read({}, { event: "payment.failed" })).toBeNull();
});

test("the payments of an order are sorted into paid, pending and failed", async () => {
  const items = ["captured", "authorized", "created", "failed", "refunded"].map((status, n) => ({ ...entity, id: `pay_${n}`, status }));
  vi.stubGlobal("fetch", async () => Response.json({ items: [...items, { ...entity, currency: "USD" }] }));
  const states = (await razorpay.paymentsFor("order_1")).map((payment) => payment.state);
  expect(states).toEqual(["paid", "pending", "pending", "failed", "failed"]);
});

test("an order for another amount is not used", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ id: "order_1", amount: 100, currency: "INR" }));
  await expect(razorpay.createOrder(600, "r")).rejects.toThrow("unexpected order");
});

test("refunds are read strictly, because skipping one could send money twice", async () => {
  const refund = { id: "rfnd_1", amount: 600, currency: "INR", status: "processed" };
  const items = ["processed", "pending", "failed", "something new"].map((status) => ({ ...refund, status }));
  vi.stubGlobal("fetch", async () => Response.json({ items }));
  expect((await razorpay.refundsFor("pay_1")).map(({ state }) => state)).toEqual(["done", "pending", "failed", "pending"]);
  vi.stubGlobal("fetch", async () => Response.json({ items: [{ ...refund, amount: "600" }] }));
  await expect(razorpay.refundsFor("pay_1")).rejects.toThrow("unexpected refund");
});

test("a low balance is told apart from other refusals, and nothing else is kept", async () => {
  const answer = (status: number, description: string) => vi.stubGlobal("fetch", async () => Response.json({ error: { description } }, { status }));
  answer(400, "Your account does not have enough balance to carry out the refund operation.");
  await expect(razorpay.refund("pay_1", 600, "r")).rejects.toMatchObject({ lowBalance: true, message: "Razorpay refused the request (400)." });
  answer(400, "Something about customer@example.com");
  await expect(razorpay.refund("pay_1", 600, "r")).rejects.toMatchObject({ lowBalance: false, message: "Razorpay refused the request (400)." });
  answer(502, "down");
  await expect(razorpay.refund("pay_1", 600, "r")).rejects.not.toHaveProperty("lowBalance");
});

test("too many requests is not a refusal, so the shop is not told that a refund went wrong", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ error: { description: "Too many requests" } }, { status: 429 }));
  for (const request of [razorpay.refundsFor("pay_1"), razorpay.refund("pay_1", 600, "r")]) {
    const failure = await request.catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(RefusedError);
  }
});

test("keys are wrong only if Razorpay says no, never because it did not answer", async () => {
  const asked: string[] = [];
  const answer = (status: number) =>
    vi.stubGlobal("fetch", async (url: string, { method }: RequestInit) => {
      asked.push(`${method} ${url}`);
      return Response.json({}, { status });
    });
  answer(200);
  expect(await razorpay.acceptsKeys()).toBe(true);
  expect(await razorpay.ownsOrder("order_1")).toBe(true);
  answer(401);
  expect(await razorpay.acceptsKeys()).toBe(false);
  answer(400);
  expect(await razorpay.ownsOrder("order_1")).toBe(false);
  for (const status of [429, 502]) {
    answer(status);
    await expect(razorpay.acceptsKeys()).rejects.toThrow();
    await expect(razorpay.ownsOrder("order_1")).rejects.toThrow();
  }
  expect(new Set(asked)).toEqual(new Set(["GET http://localhost:1/v1/orders?count=1", "GET http://localhost:1/v1/orders/order_1"]));
});

test("live keys and other addresses are refused", () => {
  expect(() => new Razorpay({ ...keys, keyId: "rzp_live_a" })).toThrow("test mode");
  expect(() => razorpayUrl("https://example.com")).toThrow("this computer");
  expect(razorpayUrl(undefined)).toBe("https://api.razorpay.com");
});

test("a saved key opens only with the right server key, shop and field", () => {
  const key = randomBytes(32);
  const name = keyName("shop-a", "key_secret");
  const saved = encrypt("secret", name, key);
  expect(saved).not.toContain("secret");
  expect(encrypt("secret", name, key)).not.toBe(saved);
  expect(decrypt(saved, name, key)).toBe("secret");
  expect(() => decrypt(saved, name, randomBytes(32))).toThrow("could not be opened");
  expect(() => decrypt(saved, keyName("shop-b", "key_secret"), key)).toThrow("could not be opened");
  expect(() => decrypt("secret", name, key)).toThrow("unknown format");
});
