import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["{apps,packages}/*/src/**/*.test.ts", "apps/web/{app,lib}/**/*.test.ts", "scripts/**/*.test.ts"] },
});
