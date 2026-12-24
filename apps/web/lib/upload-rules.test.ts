import { expect, test } from "vitest";
import { checkSize, detectFileType, HEADER_BYTES, MAX_FILES } from "./upload-rules";

const MB = 1024 * 1024;
const bytes = (text: string) => new TextEncoder().encode(text);

test("the type comes from the content", () => {
  expect(detectFileType(bytes("%PDF-1.7\n"))).toBe("application/pdf");
  expect(detectFileType(bytes(`junk\n%PDF-1.4`))).toBe("application/pdf");
  expect(detectFileType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
  expect(detectFileType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
});

test("anything else is refused", () => {
  expect(detectFileType(new Uint8Array())).toBeNull();
  expect(detectFileType(bytes("<html>"))).toBeNull();
  expect(detectFileType(bytes("PK\u0003\u0004 word file"))).toBeNull();
  expect(detectFileType(new Uint8Array([0xff, 0xd8]))).toBeNull();
  expect(detectFileType(bytes(" ".repeat(HEADER_BYTES) + "%PDF-1.7"))).toBeNull();
});

test("25 MB is the limit for one file and for the whole order", () => {
  expect(checkSize(25 * MB, [])).toBeNull();
  expect(checkSize(25 * MB + 1, [])).toContain("larger than 25 MB");
  expect(checkSize(5 * MB, [20 * MB])).toBeNull();
  expect(checkSize(5 * MB + 1, [20 * MB])).toContain("25 MB in total");
});

test("empty files, odd sizes and too many files are refused", () => {
  expect(checkSize(0, [])).toContain("empty");
  expect(checkSize(-1, [])).not.toBeNull();
  expect(checkSize(1.5, [])).not.toBeNull();
  expect(checkSize(NaN, [])).not.toBeNull();
  expect(checkSize(1, Array(MAX_FILES - 1).fill(1))).toBeNull();
  expect(checkSize(1, Array(MAX_FILES).fill(1))).toContain("10 files");
});
