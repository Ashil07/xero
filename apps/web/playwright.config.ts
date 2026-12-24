import path from "node:path";
import { defineConfig } from "@playwright/test";

// Run with: pnpm test:web. Needs the local Supabase, the sample shop and apps/web/.env.local.
process.loadEnvFile(path.join(__dirname, ".env.local"));
const { hostname } = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://missing");
if (!["127.0.0.1", "localhost"].includes(hostname)) {
  throw new Error("These tests make orders, so they only run on the local Supabase. Run: pnpm env:local");
}

// Only for these tests. They never touch the keys in .env.local or the real Razorpay.
process.env.PAYMENT_KEYS_SECRET = Buffer.alloc(32, "test").toString("base64");
process.env.CRON_SECRET = "only-for-the-browser-tests-0123456789";
process.env.RAZORPAY_API_URL = "http://127.0.0.1:3199";

export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  fullyParallel: true,
  workers: 4,
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL: "http://localhost:3100",
    viewport: { width: 390, height: 844 },
    // Browsers that are already installed, so nothing extra is downloaded.
    channel: process.platform === "win32" ? "msedge" : "chrome",
  },
  // The real build, because the development server reloads pages when its connection drops.
  webServer: [
    { command: "node e2e/fake-razorpay.mjs", url: "http://127.0.0.1:3199", reuseExistingServer: false },
    { command: "pnpm build && pnpm start --port 3100", url: "http://localhost:3100", timeout: 180_000, reuseExistingServer: false },
  ],
});
