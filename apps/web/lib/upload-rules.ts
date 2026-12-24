import { LIMITS } from "@print-shop/shared";

// Used by the browser to answer at once, and by the server, which decides.

export const MAX_FILES = 10;
export const FILE_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export type FileType = (typeof FILE_TYPES)[number];

/** How much of a file detectFileType needs. A PDF may have a little data before its own header. */
export const HEADER_BYTES = 1024;

export const WRONG_TYPE = "This is not a PDF, JPG or PNG. Save it as a PDF, then choose it again.";

/** Reads the real type from the first bytes. The file's name and claimed type can be wrong. */
export function detectFileType(header: Uint8Array): FileType | null {
  const startsWith = (...bytes: number[]) => bytes.every((byte, i) => header[i] === byte);
  if (startsWith(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  const text = String.fromCharCode(...header.subarray(0, HEADER_BYTES));
  return text.includes("%PDF-") ? "application/pdf" : null;
}

/** Returns what is wrong with adding a file of this size, or null if it fits. */
export function checkSize(size: number, otherSizes: number[]): string | null {
  const limitMb = LIMITS.fileBytes / 1024 / 1024;
  if (!Number.isSafeInteger(size) || size < 1) return "This file is empty. Choose another one.";
  if (size > LIMITS.fileBytes) return `This file is larger than ${limitMb} MB. Choose a smaller one.`;
  if (otherSizes.length >= MAX_FILES) return `One order can have ${MAX_FILES} files. Put the rest in a new order.`;
  const total = otherSizes.reduce((sum, other) => sum + other, size);
  if (total > LIMITS.fileBytes) return `One order can have ${limitMb} MB in total. Put this file in a new order.`;
  return null;
}
