// The database and the shared code must accept the same printer problems.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LASTING_PRINTER_PROBLEMS, PRINTER_PROBLEMS } from "@print-shop/shared";

const migration = readFileSync(new URL("../supabase/migrations/20261224140000_printer_reports.sql", import.meta.url), "utf8");
const listAfter = (marker: string) => {
  const start = migration.indexOf(marker);
  const list = migration.slice(start + marker.length, migration.indexOf(")", start + marker.length));
  return [...list.matchAll(/'([a-z0-9_]+)'/g)].map((match) => match[1]);
};

describe("printer problems in the database", () => {
  it("are the same list as packages/shared", () => {
    expect(listAfter("check (problem in (")).toEqual([...PRINTER_PROBLEMS]);
  });

  it("switch off the same lasting problems", () => {
    expect(listAfter("lasting_problem_is_off check (not (enabled and coalesce(problem in (")).toEqual([...LASTING_PRINTER_PROBLEMS]);
  });
});
