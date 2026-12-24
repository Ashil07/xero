import { defineConfig } from "vitest/config";

// Needs the local Supabase. Kept apart from "pnpm test", which needs nothing running.
export default defineConfig({ test: { include: ["scripts/**/*.flow.ts"], testTimeout: 30_000, hookTimeout: 60_000 } });
