import "server-only";
import { randomUUID } from "node:crypto";
import { FileProblem } from "./file-problem";
import { tooManyPages } from "./order-pages";
import { readPageSizes, type SourceFile } from "./place-pages";
import { serverDb, supabaseUrl } from "./server-db";
import { FILE_BUCKET_NAME, ORDER_TOKEN_HEADER, type UploadProblemCode, type UploadTicket } from "./upload-api";
import { checkSize, detectFileType, WRONG_TYPE } from "./upload-rules";

/** A problem the customer can be told about. Anything else becomes a general "try again". */
export class UploadError extends Error {
  constructor(
    readonly status: number,
    readonly code: UploadProblemCode,
    message: string,
  ) {
    super(message);
  }
}

export const closed = () => new UploadError(410, "closed", "This order has timed out. Start again with your files.");
const missing = () => new UploadError(404, "missing", "This file has not fully arrived yet.");
export const refused = (message: string) => new UploadError(422, "refused", message);

export type OpenOrder = { id: string; token: string };

/** Finds the order that a private token belongs to, if files can still be added to it. */
export async function findOpenOrder(request: Request): Promise<OpenOrder | null> {
  const token = request.headers.get(ORDER_TOKEN_HEADER);
  if (token === null) return null;
  if (!/^[0-9a-f]{64}$/.test(token)) throw closed();
  const { data, error } = await serverDb()
    .from("orders")
    .select("id, stage, expires_at")
    .eq("status_token", token)
    .maybeSingle();
  if (error) throw new Error(`Could not read the order (${error.code}).`);
  if (!data || data.stage !== "uploaded" || Date.parse(data.expires_at) <= Date.now()) throw closed();
  return { id: data.id, token };
}

export async function createOrder(shop: { id: string; mixedFileMode: string }): Promise<OpenOrder> {
  const { data, error } = await serverDb()
    .from("orders")
    .insert({ shop_id: shop.id, mixed_file_mode: shop.mixedFileMode })
    .select("id, status_token")
    .single();
  if (error) throw new Error(`Could not create the order (${error.code}).`);
  return { id: data.id, token: data.status_token };
}

/** Allows one upload, to a new random path in this order's folder. */
export async function createTicket(order: OpenOrder): Promise<UploadTicket> {
  const path = `${order.id}/${randomUUID()}`;
  const { data, error } = await serverDb().storage.from(FILE_BUCKET_NAME).createSignedUploadUrl(path);
  if (error) throw new Error(`Could not allow the upload (${error.name}).`);
  return { orderToken: order.token, path, signature: data.token, endpoint: uploadEndpoint(supabaseUrl()) };
}

/** Hosted projects have a separate address that is faster for large files. */
function uploadEndpoint(projectUrl: string): string {
  const url = new URL("/storage/v1/upload/resumable/sign", projectUrl);
  url.hostname = url.hostname.replace(/^([a-z0-9]+)\.supabase\.co$/, "$1.storage.supabase.co");
  return url.href;
}

const CUSTOMER_FILE = /^[0-9a-f-]{36}$/;

/** The sizes of the files that have arrived for an order. */
export async function storedFiles(orderId: string): Promise<{ path: string; size: number }[]> {
  const { data, error } = await serverDb().storage.from(FILE_BUCKET_NAME).list(orderId, { limit: 1000 });
  if (error) throw new Error(`Could not list the order's files (${error.name}).`);
  // The print-ready PDF is in the same folder, but does not count as the customer's file.
  return data
    .filter((file) => CUSTOMER_FILE.test(file.name))
    .map((file) => ({ path: `${orderId}/${file.name}`, size: Number(file.metadata?.size) }));
}

/** Checks a file that has arrived and adds it to the order. Safe to call again for the same file. */
export async function acceptFile(order: OpenOrder, path: string): Promise<void> {
  checkPath(order, path);
  const db = serverDb();
  const known = await db.from("order_files").select("deleted_at").eq("storage_path", path).maybeSingle();
  if (known.error) throw new Error(`Could not read the order's files (${known.error.code}).`);
  if (known.data?.deleted_at) return removeAndRefuse(path, "This file was removed. Choose it again to print it.");
  if (known.data) return;

  const files = await storedFiles(order.id);
  const file = files.find((stored) => stored.path === path);
  if (!file) throw missing();

  const others = files.filter((stored) => stored !== file).map((stored) => stored.size);
  const sizeProblem = checkSize(file.size, others);
  if (sizeProblem) return removeAndRefuse(path, sizeProblem);
  const bytes = await downloadFile(path);
  const type = detectFileType(bytes);
  if (!type) return removeAndRefuse(path, WRONG_TYPE);
  const pages = await countPages({ type, bytes });
  if (typeof pages === "string") return removeAndRefuse(path, pages);

  const { error } = await db
    .from("order_files")
    .insert({ order_id: order.id, storage_path: path, mime_type: type, page_count: pages });
  if (error?.code === "23505") return; // The same request arrived twice.
  if (error?.code === "23514") throw closed(); // The order was placed a moment ago.
  if (error) throw new Error(`Could not save the file (${error.code}).`);
}

/** Takes a file off an order and deletes it. Safe to call again, and for a file that never arrived. */
export async function removeFile(order: OpenOrder, path: string): Promise<void> {
  checkPath(order, path);
  const db = serverDb();
  // A PDF that was already made still has this file in it, so it goes too. The database refuses this
  // once the order is locked, and locks no order without a PDF.
  const old = await db.from("order_files").select("print_ready_path").eq("order_id", order.id).not("print_ready_path", "is", null);
  if (old.error) throw new Error(`Could not read the order's files (${old.error.code}).`);
  if (old.data.length > 0) {
    const cleared = await db.from("order_files").update({ print_ready_path: null, sha256: null }).eq("order_id", order.id);
    if (cleared.error?.code === "23514") throw closed();
    if (cleared.error) throw new Error(`Could not remove the old PDF (${cleared.error.code}).`);
  }
  const { error } = await db
    .from("order_files")
    .update({ deleted_at: new Date().toISOString() })
    .eq("storage_path", path)
    .is("print_ready_path", null)
    .is("deleted_at", null);
  if (error) throw new Error(`Could not remove the file (${error.code}).`);
  const kept = await db.from("order_files").select("id").eq("storage_path", path).is("deleted_at", null).maybeSingle();
  if (kept.error) throw new Error(`Could not read the order's files (${kept.error.code}).`);
  if (kept.data) throw closed();
  await deleteStored([path, ...old.data.map((row) => row.print_ready_path as string)]);
}

/** Without this, a customer could use or delete a file from someone else's order. */
function checkPath(order: OpenOrder, path: string): void {
  const [folder, name, ...rest] = path.split("/");
  if (folder !== order.id || !name || !CUSTOMER_FILE.test(name) || rest.length > 0) throw missing();
}

async function removeAndRefuse(path: string, message: string): Promise<never> {
  await deleteStored([path]);
  throw refused(message);
}

export async function deleteStored(paths: string[]): Promise<void> {
  const { error } = await serverDb().storage.from(FILE_BUCKET_NAME).remove(paths);
  if (error) throw new Error(`Could not delete a file (${error.name}).`);
}

/** Opens the file the way the print-ready PDF will. Returns what is wrong if it cannot be printed. */
async function countPages(file: SourceFile): Promise<number | string> {
  try {
    const count = (await readPageSizes(file)).length;
    return tooManyPages(count) ?? count;
  } catch (error) {
    if (error instanceof FileProblem) return error.message;
    throw error;
  }
}

export async function downloadFile(path: string): Promise<Uint8Array> {
  const { data, error } = await serverDb().storage.from(FILE_BUCKET_NAME).download(path);
  if (error) throw new Error(`Could not read the file (${error.name}).`);
  return new Uint8Array(await data.arrayBuffer());
}

/** Runs a route and turns problems into answers the page can show. */
export async function answer(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof UploadError) {
      return Response.json({ code: error.code, message: error.message }, { status: error.status });
    }
    // Our own messages hold only an error code, never a path, link or token.
    console.error("Order request failed:", error instanceof Error ? error.message : "unknown error");
    return Response.json({ code: "server", message: "Something went wrong. Try again." }, { status: 500 });
  }
}

/** Reads a small JSON body. Every field is still untrusted. */
export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== "object" || body === null) throw badRequest();
  return body as Record<string, unknown>;
}

export const badRequest = () => new UploadError(400, "bad_request", "Something is missing. Reload the page and try again.");
