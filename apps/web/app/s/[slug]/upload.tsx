"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { LIMITS } from "@print-shop/shared";
import type { UploadItem, UploadQueue } from "@/lib/upload-queue";
import { FILE_TYPES, MAX_FILES } from "@/lib/upload-rules";

type Props = {
  queue: UploadQueue;
  items: UploadItem[];
  closedMessage: string | null;
  /** Page numbers of each file in the whole order. */
  ranges: Map<string, { first: number; last: number }> | null;
};

export function Upload({ queue, items, closedMessage, ranges }: Props) {
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const input = useRef<HTMLInputElement>(null);

  const takeFiles = () => {
    const files = Array.from(input.current?.files ?? []);
    if (files.length === 0) return;
    input.current!.value = ""; // So the same file can be chosen again.
    void queue.add(files);
  };

  useEffect(() => {
    // On slow internet, files can be chosen before this code has loaded.
    takeFiles();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page is ready
  }, [queue]);

  if (closedMessage) {
    return (
      <section className="px-5 py-6" role="alert">
        <h2 className="text-xl font-bold">{closedMessage}</h2>
        <button type="button" onClick={() => queue.startAgain()} className="mt-4 min-h-12 w-full rounded-md bg-board font-semibold text-white">
          Start again
        </button>
      </section>
    );
  }

  return (
    <section className="px-5 py-6" aria-labelledby="files-heading">
      <h2 id="files-heading" className="text-xl font-bold">
        {items.length === 0 ? "Choose files to print" : "Your files"}
      </h2>
      <p className="mt-1 text-sm text-quiet">
        PDF, JPG or PNG. Up to {MAX_FILES} files, {LIMITS.fileBytes / 1024 / 1024} MB in total.
      </p>

      {items.length > 0 && (
        <ul className="mt-4 divide-y divide-rule border-y border-rule">
          {items.map((item) => (
            <FileRow
              key={item.id}
              item={item}
              online={online}
              range={items.length > 1 ? ranges?.get(item.id) : undefined}
              onRemove={() => queue.remove(item.id)}
            />
          ))}
        </ul>
      )}

      <label
        className={`mt-5 flex min-h-13 cursor-pointer items-center justify-center rounded-md px-5 text-lg font-semibold has-focus-visible:outline-3 has-focus-visible:outline-offset-3 has-focus-visible:outline-board ${
          items.length === 0 ? "bg-board text-white" : "border-2 border-board text-board"
        }`}
      >
        {items.length === 0 ? "Choose files" : "Add more files"}
        <input ref={input} type="file" multiple accept={FILE_TYPES.join(",")} onChange={takeFiles} className="sr-only" />
      </label>
    </section>
  );
}

type RowProps = { item: UploadItem; online: boolean; range: { first: number; last: number } | undefined; onRemove: () => void };

function FileRow({ item, online, range, onRemove }: RowProps) {
  const percent = item.state === "done" ? 100 : Math.min(99, Math.floor((item.sent / item.size) * 100)) || 0;
  const name = item.name ?? `${typeName(item)} file`;
  return (
    <li className="flex items-center gap-4 py-3">
      <Sheet percent={percent} item={item} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{name}</p>
        <p className="text-sm text-quiet tabular-nums">{size(item.size)}{pageText(item, range)}</p>
        <p role={item.state === "uploading" ? undefined : "status"} className={`text-sm font-medium tabular-nums ${tone(item)}`}>
          {statusText(item, percent, online)}
        </p>
      </div>
      <button type="button" onClick={onRemove} aria-label={`Remove ${name}`} className="min-h-12 px-2 text-sm font-semibold underline underline-offset-4">
        Remove
      </button>
    </li>
  );
}

/** A small A4 page that fills from the top, the way paper comes out of a printer. */
function Sheet({ percent, item }: { percent: number; item: UploadItem }) {
  const colour = item.state === "done" ? "bg-good" : item.state === "waiting" || item.state === "paused" ? "bg-warn" : "bg-board";
  return (
    <div
      role="progressbar"
      aria-label="Uploaded"
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      className={`relative aspect-[210/297] w-10 shrink-0 overflow-hidden rounded-xs border-2 ${item.state === "failed" ? "border-bad" : "border-quiet"}`}
    >
      <div className={`absolute inset-0 origin-top transition-transform motion-reduce:transition-none ${colour}`} style={{ transform: `scaleY(${percent / 100})` }} />
      {item.state === "done" && (
        <svg viewBox="0 0 20 20" aria-hidden className="absolute inset-0 m-auto w-6 fill-none stroke-white stroke-[2.5]">
          <path d="m5 10.5 3.5 3.5L15 7" />
        </svg>
      )}
    </div>
  );
}

function statusText(item: UploadItem, percent: number, online: boolean): string {
  switch (item.state) {
    case "queued":
      return "Waiting for its turn";
    case "uploading":
      return item.sent >= item.size ? "Checking the file" : `Uploading, ${percent}%`;
    case "waiting":
      return online
        ? `Weak connection at ${percent}%. Trying again.`
        : `No internet. Stopped at ${percent}%, and will continue by itself.`;
    case "done":
      return "Uploaded";
    default:
      return item.message ?? "This file did not upload.";
  }
}

function tone(item: UploadItem): string {
  if (item.state === "done") return "text-good";
  if (item.state === "failed") return "text-bad";
  return item.state === "waiting" || item.state === "paused" ? "text-warn" : "text-quiet";
}

/** With several files, the numbers to use in "Pages to print". */
function pageText(item: UploadItem, range: RowProps["range"]): string {
  if (range) return range.first === range.last ? `, page ${range.first}` : `, pages ${range.first} to ${range.last}`;
  if (!item.pages) return "";
  return item.pages.length === 1 ? ", 1 page" : `, ${item.pages.length} pages`;
}

function typeName(item: UploadItem): string {
  if (item.type === "application/pdf") return "PDF";
  return item.type === "image/png" ? "PNG" : "JPG";
}

function size(bytes: number): string {
  const mb = bytes / 1024 / 1024;
  return mb >= 0.1 ? `${mb.toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
}

function subscribeOnline(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}
