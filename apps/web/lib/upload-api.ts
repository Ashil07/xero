import type { FileType } from "./upload-rules";

// What the browser and the two upload routes send each other.

export const FILE_BUCKET_NAME = "order-files";

/** The order's private token goes in a header, because addresses end up in server logs. */
export const ORDER_TOKEN_HEADER = "x-order-token";

export type StartUploadBody = { shop: string; size: number; type: FileType };
export type UploadTicket = {
  orderToken: string;
  /** Where the file goes. */
  path: string;
  /** Allows an upload to that path only, for 2 hours. */
  signature: string;
  endpoint: string;
};
/** Finishes or removes one upload. */
export type FileBody = { path: string };

/** missing: the file has not fully arrived. closed: the order timed out or was already placed. */
export type UploadProblemCode = "bad_request" | "refused" | "missing" | "closed" | "server";
export type UploadProblem = { code: UploadProblemCode; message: string };
