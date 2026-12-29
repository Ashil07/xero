// Stands in for Razorpay's API in the browser tests. Keeps everything in memory.
// Tests add payments with POST /test/orders/<id>/payments, as if a customer had paid. A payment can say how
// its refund goes: "processed", "pending", "failed", "low_balance", or "lost" (it is sent, but the answer is not).
// POST /test/payments/<id> changes that. GET /test/payments/<id> lists the refunds.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

const login = (keys) => `Basic ${Buffer.from(keys).toString("base64")}`;
/** Which account each pair of keys belongs to. An owner can make new keys for the same account. */
const LOGINS = new Map([
  [login("rzp_test_fake:fake-secret"), "main"],
  [login("rzp_test_renewed:renewed-secret"), "main"],
  [login("rzp_test_other:other-secret"), "other"],
]);
const orders = new Map();
const payments = new Map();

createServer(async (request, response) => {
  const send = (status, body) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks)) : {};
  const [, area, , id] = request.url.split("/");
  if (request.url === "/") return send(200, {});

  if (area === "test" && request.url.startsWith("/test/payments/")) {
    const payment = payments.get(id);
    if (request.method === "GET") return send(200, payment.refunds);
    if (body.refund) payment.refund = body.refund;
    for (const refund of payment.refunds) if (body.status) refund.status = body.status;
    return send(200, {});
  }
  if (area === "test") {
    const { refund = "processed", ...payment } = body;
    orders.get(id).payments.push({ currency: "INR", order_id: id, ...payment });
    payments.set(payment.id, { ...payment, refund, refunds: [] });
    return send(200, {});
  }
  const account = LOGINS.get(request.headers.authorization);
  if (!account) return send(401, { error: { code: "BAD_REQUEST_ERROR" } });
  if (request.url === "/v1/orders?count=1") return send(200, { entity: "collection", count: 0, items: [] });
  if (request.method === "POST" && request.url === "/v1/orders") {
    // The rules from Razorpay's documentation.
    const { capture, capture_options: options } = body.payment;
    if (!Number.isInteger(body.amount) || body.amount < 100 || body.currency !== "INR" || body.receipt.length > 40) return send(400, {});
    if (capture !== "automatic" || options.automatic_expiry_period < 12 || options.manual_expiry_period < options.automatic_expiry_period) return send(400, {});
    const order = { id: `order_${randomUUID()}`, amount: body.amount, currency: body.currency, status: "created" };
    orders.set(order.id, { ...order, account, payments: [] });
    return send(200, order);
  }
  if (request.url.startsWith("/v1/payments/")) {
    const payment = payments.get(id);
    if (!payment) return send(400, {});
    if (request.method === "GET") return send(200, { entity: "collection", count: payment.refunds.length, items: payment.refunds });
    // The rules and words from Razorpay's documentation.
    const refuse = (description) => send(400, { error: { code: "BAD_REQUEST_ERROR", description } });
    const returned = payment.refunds.reduce((sum, refund) => sum + refund.amount, 0);
    if (payment.refund === "low_balance") return refuse("Your account does not have enough balance to carry out the refund operation.");
    if (payment.refunds.some((refund) => refund.receipt === body.receipt)) return refuse("Duplicate receipt found for this refund request.");
    if (!Number.isInteger(body.amount) || returned + body.amount > payment.amount) return refuse("The payment has been fully refunded already.");
    const status = payment.refund === "lost" ? "processed" : payment.refund;
    const refund = { id: `rfnd_${randomUUID()}`, payment_id: id, amount: body.amount, currency: "INR", receipt: body.receipt, status };
    payment.refunds.push(refund);
    return payment.refund === "lost" ? request.socket.destroy() : send(200, refund);
  }
  const order = orders.get(id);
  if (order?.account !== account) return send(400, {}); // Also for an order of another account.
  if (request.url === `/v1/orders/${id}`) return send(200, { id, amount: order.amount, currency: order.currency });
  return send(200, { entity: "collection", count: order.payments.length, items: order.payments });
}).listen(3199, "127.0.0.1");
