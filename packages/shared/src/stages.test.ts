import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { ORDER_MOVES, ORDER_STAGES } from "./index.ts";

const migrations = new URL("../../../supabase/migrations/", import.meta.url);
const sql = readdirSync(migrations)
  .sort()
  .map((name) => readFileSync(new URL(name, migrations), "utf8"))
  .join("\n");

test("the stage moves here match the ones in the database", () => {
  const inDatabase = [...sql.matchAll(/\('(\w+)', '(\w+)', '\{[\w,]+\}'\)/g)].map((m) => `${m[1]} > ${m[2]}`);
  const here = ORDER_STAGES.flatMap((from) => ORDER_MOVES[from].map((to) => `${from} > ${to}`));
  expect(inDatabase.sort()).toEqual(here.sort());
});

test("finished orders cannot move", () => {
  expect(ORDER_STAGES.filter((stage) => ORDER_MOVES[stage].length === 0)).toEqual(["collected", "cancelled", "expired"]);
});
