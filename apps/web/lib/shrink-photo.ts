import type { FileType } from "./upload-rules";

/** A4 at 300 dots per inch. More than this does not print any sharper. */
const LONG_SIDE = 3508;
const SHORT_SIDE = 2480;
/** Smaller files than these are left alone, so they do not lose quality for nothing. */
const SMALL_JPEG = 1024 * 1024;
const SMALL_PNG = 2 * 1024 * 1024;

export type ReadyFile = { blob: Blob; type: FileType };

/**
 * Makes a photo smaller before it is uploaded. A redrawn photo is also the right way up, and no
 * longer holds the place where it was taken. PDFs are not changed.
 */
export async function shrinkPhoto(file: File, type: FileType): Promise<ReadyFile> {
  const original: ReadyFile = { blob: file, type };
  if (type === "application/pdf") return original;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return original; // The preview tells the customer if the photo is damaged.
  }
  try {
    const { width, height } = bitmap;
    const scale = Math.min(1, LONG_SIDE / Math.max(width, height), SHORT_SIDE / Math.min(width, height));
    const small = file.size <= (type === "image/png" ? SMALL_PNG : SMALL_JPEG);
    if (scale === 1 && small && (type === "image/png" || !(await hasCameraData(file)))) return original;

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext("2d");
    if (!context) return original;
    context.fillStyle = "#fff"; // See-through parts would turn black in a JPEG.
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    canvas.width = 0; // Phones are slow to free this memory otherwise.
    return blob ? { blob, type: "image/jpeg" } : original;
  } finally {
    bitmap.close();
  }
}

/** Cameras save the rotation and the place inside the photo, near the start. */
async function hasCameraData(file: File): Promise<boolean> {
  const start = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
  return new TextDecoder("latin1").decode(start).includes("Exif\0\0");
}
