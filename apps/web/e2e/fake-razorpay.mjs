// Stands in for Razorpay's API in the browser tests. Keeps everything in memory.
// Tests add payments with POST /test/orders/<id>/payments, as if a customer had paid.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

const LOGIN = `Basic ${Buffer.from("rzp_test_fake:fake-secret").toString("base64")}`;
const orders = new Map();

createServer(async (request, response) => {
  const send = (status, body) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks)) : {};
  const [, area, , id] = request.url.split("/");
  if (request.url === "/") return send(200, {});

  if (area === "test") {
    orders.get(id).payments.push({ currency: "INR", order_id: id, ...body });
    return send(200, {});
  }
  if (request.headers.authorization !== LOGIN) return send(401, { error: { code: "BAD_REQUEST_ERROR" } });
  if (request.method === "POST" && request.url === "/v1/orders") {
    // The rules from Razorpay's documentation.
    const { capture, capture_options: options } = body.payment;
    if (!Number.isInteger(body.amount) || body.amount < 100 || body.currency !== "INR" || body.receipt.length > 40) return send(400, {});
    if (capture !== "automatic" || options.automatic_expiry_period < 12 || options.manual_expiry_period < options.automatic_expiry_period) return send(400, {});
    const order = { id: `order_${randomUUID()}`, amount: body.amount, currency: body.currency, status: "created" };
    orders.set(order.id, { ...order, payments: [] });
    return send(200, order);
  }
  const order = orders.get(id);
  if (!order) return send(400, {});
  return send(200, { entity: "collection", count: order.payments.length, items: order.payments });
}).listen(3199, "127.0.0.1");
