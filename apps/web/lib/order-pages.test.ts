import { expect, test } from "vitest";
import { joinPages, tooManyPages } from "./order-pages";
import type { UploadItem } from "./upload-queue";

const size = { width: 1, height: 2 };
const item = (id: string, pages: number | null, state: UploadItem["state"] = "done"): UploadItem => ({
  id, name: null, size: 1, type: "application/pdf", state, sent: 1, message: null, file: null,
  pages: pages === null ? null : Array(pages).fill(size),
});

test("pages are numbered through all files, in the order they were chosen", () => {
  const joined = joinPages([item("a", 2), item("bad", null, "failed"), item("b", 1)])!;
  expect(joined.sources).toEqual([{ fileId: "a", page: 1 }, { fileId: "a", page: 2 }, { fileId: "b", page: 1 }]);
  expect(joined.ranges.get("b")).toEqual({ first: 3, last: 3 });
});

test("page numbers wait until every file has been read", () => {
  expect(joinPages([item("a", 2), item("b", null, "uploading")])).toBeNull();
});

test("200 pages is the limit", () => {
  expect(tooManyPages(200)).toBeNull();
  expect(tooManyPages(201)).toContain("201 pages");
});
