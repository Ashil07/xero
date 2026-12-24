import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// Tests that print for real on "Test Shop Printer" through the print program. Windows only.
// They take any order that lands on their printer, so they run alone, one at a time, never next to the other tests.
// Run with: pnpm --filter @print-shop/web exec playwright test --config playwright.pc.config.ts
export default defineConfig({ ...base, testDir: "e2e-pc", fullyParallel: false, workers: 1 });
