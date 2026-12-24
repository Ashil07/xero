import { deviceFromRequest } from "@/lib/device-auth";
import { serverDb } from "@/lib/server-db";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Download links last 5 minutes. */
const LINK_SECONDS = 300;
const noStore = { "cache-control": "no-store" };

/**
 * The shop's PC asks for a short-lived link to one job's print-ready PDF, and the hash to check it against.
 * The file store is private and the PC has no key for it, so only this route can hand out a link,
 * and only for a job of the PC's own shop that is printing on one of its printers, or that one of its printers may take next
 * (the same rule as start_print_job, which includes jobs stuck on a printer that cannot print now).
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const pc = await deviceFromRequest(request);
  if (pc instanceof Response) return pc;

  const { id } = await params;
  const notFound = Response.json({ error: "This print job is not part of the shop." }, { status: 404, headers: noStore });
  if (!UUID.test(id)) return notFound;

  // Read as the PC, so the database only shows its own shop's jobs.
  const { data: job, error } = await pc.db
    .from("print_jobs")
    .select("order_id, stage, orders (order_number)")
    .eq("id", id)
    .maybeSingle();
  if (error) return Response.json({ error: "Could not read the job. Try again in a minute." }, { status: 503, headers: noStore });
  if (!job) return notFound;
  if (job.stage !== "queued" && job.stage !== "printing") {
    return Response.json({ error: "This job is not waiting to print any more." }, { status: 409, headers: noStore });
  }
  const allowed = await pc.db.rpc("pc_may_download", { p_job_id: id });
  if (allowed.error) return Response.json({ error: "Could not check the job. Try again in a minute." }, { status: 503, headers: noStore });
  if (allowed.data !== true) {
    return Response.json({ error: "This job is waiting for another PC's printer." }, { status: 403, headers: noStore });
  }

  const server = serverDb();
  const { data: file } = await server
    .from("order_files")
    .select("print_ready_path, sha256")
    .eq("order_id", job.order_id)
    .not("print_ready_path", "is", null)
    .is("deleted_at", null)
    .maybeSingle();
  if (!file?.print_ready_path || !file.sha256) {
    return Response.json({ error: "The print-ready file is missing. Ask the shop owner to check the order." }, { status: 409, headers: noStore });
  }
  const signed = await server.storage.from("order-files").createSignedUrl(file.print_ready_path, LINK_SECONDS);
  if (signed.error) return Response.json({ error: "Could not make a download link. Try again in a minute." }, { status: 503, headers: noStore });

  const order = job.orders as unknown as { order_number: number };
  return Response.json({ url: signed.data.signedUrl, sha256: file.sha256, orderNumber: order.order_number }, { headers: noStore });
}
