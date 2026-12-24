import { isCronCall } from "@/lib/cron-secret";
import { runCleanup } from "@/lib/file-cleanup";

export const maxDuration = 60;

/** Runs every 15 minutes: deletes customers' files when due, and ends orders that were never finished. Safe to run twice. */
export async function POST(request: Request) {
  if (!isCronCall(request.headers.get("authorization"))) return Response.json({ message: "Not allowed." }, { status: 401 });
  try {
    return Response.json(await runCleanup());
  } catch (error) {
    // Only our own message: never a file name or path.
    console.error("File cleanup failed:", error instanceof Error ? error.message : "unknown error");
    return Response.json({ message: "The cleanup failed." }, { status: 500 });
  }
}
