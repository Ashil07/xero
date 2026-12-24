import { DetailedError, Upload } from "tus-js-client";
import { FILE_BUCKET_NAME, type UploadTicket } from "./upload-api";
import type { FileType } from "./upload-rules";

/** Supabase accepts only this size for each piece. */
const PIECE_BYTES = 6 * 1024 * 1024;
/** On a phone, a lost connection can go silent without an error. */
const STALLED_AFTER_MS = 60_000;

/** interrupted: try again from where it stopped. refused: trying again will not help. */
export type UploadResult = "arrived" | "interrupted" | "refused";

export type UploadJob = {
  file: File;
  type: FileType;
  ticket: UploadTicket;
  /** Where a started upload continues. Null starts from the beginning. */
  url: string | null;
  signal: AbortSignal;
  onUrl: (url: string) => void;
  onProgress: (sentBytes: number) => void;
};

/** Sends a file, or the rest of it, until it arrives or something stops it. */
export function uploadOnce(job: UploadJob): Promise<UploadResult> {
  return new Promise((resolve) => {
    let stallTimer: ReturnType<typeof setTimeout>;

    const finish = (result: UploadResult) => {
      clearTimeout(stallTimer);
      window.removeEventListener("offline", interrupt);
      job.signal.removeEventListener("abort", interrupt);
      resolve(result);
    };
    const interrupt = () => {
      void upload.abort().catch(() => {});
      finish("interrupted");
    };
    const watchForStall = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(interrupt, STALLED_AFTER_MS);
    };

    const upload = new Upload(job.file, {
      endpoint: job.ticket.endpoint,
      uploadUrl: job.url,
      headers: { "x-signature": job.ticket.signature },
      // The file's name is left out on purpose.
      metadata: { bucketName: FILE_BUCKET_NAME, objectName: job.ticket.path, contentType: job.type },
      chunkSize: PIECE_BYTES,
      // The upload queue retries and remembers uploads itself.
      retryDelays: null,
      storeFingerprintForResuming: false,
      onUploadUrlAvailable: () => {
        if (upload.url) job.onUrl(upload.url);
      },
      onProgress: (sent) => {
        watchForStall();
        job.onProgress(sent);
      },
      onSuccess: () => finish("arrived"),
      onError: (error) => finish(isTemporary(error) ? "interrupted" : "refused"),
    });

    window.addEventListener("offline", interrupt);
    job.signal.addEventListener("abort", interrupt);
    watchForStall();
    upload.start();
  });
}

/** No answer, a busy server, or a piece that is still locked by the broken connection. */
function isTemporary(error: Error): boolean {
  if (!(error instanceof DetailedError)) return false;
  const status = error.originalResponse?.getStatus() ?? 0;
  return status === 0 || status >= 500 || [408, 409, 423, 429].includes(status);
}
