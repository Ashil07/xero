import { describe, expect, it } from "vitest";
import { isLocalSite, looksLikeSecretKey, siteUrl } from "./config.ts";

const token = (payload: object) => `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.y`;

describe("the website address", () => {
  it("uses the local website while developing", () => {
    expect(siteUrl({}, false)).toEqual({ ok: true, url: "http://localhost:3000" });
    expect(siteUrl({ PRINT_AGENT_SITE_URL: "http://127.0.0.1:3100/" }, false)).toEqual({ ok: true, url: "http://127.0.0.1:3100" });
  });

  it("needs https for any website that is not on this computer", () => {
    expect(siteUrl({ PRINT_AGENT_SITE_URL: "http://example.com" }, false).ok).toBe(false);
    expect(siteUrl({ PRINT_AGENT_SITE_URL: "https://example.com" }, false)).toEqual({ ok: true, url: "https://example.com" });
    expect(siteUrl({ PRINT_AGENT_SITE_URL: "nonsense" }, false).ok).toBe(false);
  });

  it("the installed program ignores the developer's address", () => {
    const installed = siteUrl({ PRINT_AGENT_SITE_URL: "http://localhost:3000" }, true);
    expect(installed.ok).toBe(false);
  });

  it("knows a website on this computer", () => {
    expect(isLocalSite("http://localhost:3000")).toBe(true);
    expect(isLocalSite("http://127.0.0.1:3100")).toBe(true);
    expect(isLocalSite("https://localhost.example.com")).toBe(false);
    expect(isLocalSite("file:///C:/")).toBe(false);
  });
});

describe("secret keys", () => {
  it("spots the database's secret keys", () => {
    expect(looksLikeSecretKey("sb_secret_abc123")).toBe(true);
    expect(looksLikeSecretKey(token({ role: "service_role" }))).toBe(true);
    expect(looksLikeSecretKey("a.b.c")).toBe(true);
  });

  it("accepts the public keys", () => {
    expect(looksLikeSecretKey("sb_publishable_abc123")).toBe(false);
    expect(looksLikeSecretKey(token({ role: "anon" }))).toBe(false);
  });
});
