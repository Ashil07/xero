import { expect, test } from "vitest";
import { webhookAddress } from "./webhook-address";

test("the address uses the site's own address, and ends with the account", () => {
  expect(webhookAddress("https://shop.example/anything", "http://localhost:3000", "abc")).toEqual({ url: "https://shop.example/api/webhooks/razorpay/abc", reachable: true });
  expect(webhookAddress(undefined, "https://shop.example", "abc")?.url).toBe("https://shop.example/api/webhooks/razorpay/abc");
  expect(webhookAddress("not an address", "https://shop.example", "abc")).toBeNull();
});

test("an address that Razorpay cannot reach is told apart", () => {
  for (const site of ["http://localhost:3000", "https://127.0.0.1", "http://192.168.1.5:3000", "https://172.20.0.1", "http://shop.example", "https://shop.example:8443"])
    expect(webhookAddress(site, "", "abc")?.reachable, site).toBe(false);
  expect(webhookAddress("https://172.example.com", "", "abc")?.reachable).toBe(true);
});
