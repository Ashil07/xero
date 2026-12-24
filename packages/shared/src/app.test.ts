import { expect, test } from "vitest";
import { APP_NAME } from "./index.ts";

test("the app has a name", () => {
  expect(APP_NAME).toBe("Print Shop");
});
