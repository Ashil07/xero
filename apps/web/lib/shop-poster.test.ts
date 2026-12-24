import { expect, test } from "vitest";
import { shopPageUrl } from "./shop-poster";

test("the QR opens the shop's page on the site address", () => {
  expect(shopPageUrl("https://print.example", "http://localhost:3000", "sample-shop")).toBe("https://print.example/s/sample-shop");
});
test("a trailing slash or path on the site address is ignored", () => {
  expect(shopPageUrl("https://print.example/app/", "http://x", "sample-shop")).toBe("https://print.example/s/sample-shop");
});
test("without a site address, the address the page was opened on is used", () => {
  expect(shopPageUrl(undefined, "http://localhost:3000", "sample-shop")).toBe("http://localhost:3000/s/sample-shop");
  expect(shopPageUrl("  ", "http://localhost:3000", "sample-shop")).toBe("http://localhost:3000/s/sample-shop");
});
test("a broken address or slug gives no QR, rather than a wrong one", () => {
  expect(shopPageUrl("not a url", "http://x", "sample-shop")).toBeNull();
  expect(shopPageUrl("javascript:alert(1)", "http://x", "sample-shop")).toBeNull();
  expect(shopPageUrl("https://print.example", "http://x", "../admin")).toBeNull();
});
