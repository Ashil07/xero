"use client";

import { useEffect, useRef, useState } from "react";
import { planSheets, type OrderSettings } from "@print-shop/shared";
import { layoutSides, type Side } from "@/lib/layout";
import type { OrderPages } from "@/lib/order-pages";
import type { OpenedFile } from "@/lib/pdf-preview";

type Props = {
  settings: OrderSettings;
  pages: OrderPages;
  opened: ReadonlyMap<string, OpenedFile>;
  /** A setting is wrong right now, so this shows the last ones that worked. */
  outdated: boolean;
};

/** Shows one side of paper at a time, drawn from the phone's own copy of the files. */
export function Preview({ settings, pages, opened, outdated }: Props) {
  const [chosen, setChosen] = useState(0);
  const sides = layoutSides(settings, pages.sizes);
  const { sheetCount } = planSheets(settings, pages.sizes.length);
  const index = Math.min(chosen, sides.length - 1);
  const side = sides[index]!;
  const hasBack = sides[index + 1]?.back;

  return (
    <section className="border-t border-rule bg-desk px-5 py-6" aria-labelledby="preview-heading">
      <h2 id="preview-heading" className="text-xl font-bold">Preview</h2>
      {outdated ? (
        <p className="mt-1 text-sm font-medium text-bad">Fix the setting marked in red to update this.</p>
      ) : (
        <p className="mt-1 text-sm text-quiet">
          {sheetCount === 1 ? "1 sheet of A4 paper" : `${sheetCount} sheets of A4 paper`}
          {settings.copies > 1 && `, for ${settings.copies} copies`}
        </p>
      )}
      <Paper side={side} number={index + 1} total={sides.length} pages={pages} opened={opened} />
      <div className="mt-4 flex items-center justify-between gap-3">
        <Move label="Back" disabled={index === 0} onClick={() => setChosen(index - 1)} />
        <p className="text-center text-sm font-medium tabular-nums" role="status">
          {settings.sides === "double" ? `Sheet ${side.sheet}, ${side.back ? "back" : hasBack ? "front" : "front, blank back"}` : `Side ${index + 1} of ${sides.length}`}
        </p>
        <Move label="Next" disabled={index === sides.length - 1} onClick={() => setChosen(index + 1)} />
      </div>
    </section>
  );
}

function Paper(props: { side: Side; number: number; total: number; pages: OrderPages; opened: ReadonlyMap<string, OpenedFile> }) {
  const { side, number, total, pages, opened } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState<{ key: string; ok: boolean } | null>(null);
  // Changes only when something on this side really changes, so typing elsewhere does not redraw it.
  const parts = side.pages.map((page) => ({ ...page, source: pages.sources[page.page - 1]! }));
  const missing = parts.some(({ source }) => !opened.has(source.fileId));
  const key = JSON.stringify([side.width, side.height, parts, missing]);

  useEffect(() => {
    let stopped = false;
    const [width, height, wanted] = JSON.parse(key) as [number, number, typeof parts];
    const draw = async () => {
      const target = canvas.current!;
      // Drawn apart and shown when ready, so a slow page never lands on top of a newer one.
      const next = document.createElement("canvas");
      const scale = (target.clientWidth * Math.min(window.devicePixelRatio, 2)) / width;
      next.width = Math.round(width * scale);
      next.height = Math.round(height * scale);
      const context = next.getContext("2d")!;
      context.fillStyle = "#fff";
      context.fillRect(0, 0, next.width, next.height);
      for (const { x, y, width: w, height: h, turn, source } of wanted) {
        const box = { x: x * scale, y: y * scale, width: w * scale, height: h * scale };
        await opened.get(source.fileId)?.draw(source.page, next, box, turn);
        if (stopped) return;
      }
      target.width = next.width;
      target.height = next.height;
      target.getContext("2d")!.drawImage(next, 0, 0);
      next.width = 0;
    };
    draw().then(
      () => !stopped && setDrawn({ key, ok: true }),
      () => !stopped && setDrawn({ key, ok: false }),
    );
    return () => {
      stopped = true;
    };
  }, [key, opened]);

  const ready = drawn?.key === key;
  return (
    <div
      className="relative mx-auto mt-4 bg-white shadow-[0_1px_6px_rgb(19_28_48/0.35)]"
      // The same paper keeps the same scale when it is turned on its side.
      style={{ aspectRatio: `${side.width} / ${side.height}`, width: side.width > side.height ? "100%" : "71%" }}
      data-ready={ready && !missing}
    >
      <canvas
        ref={canvas}
        role="img"
        aria-label={`Side ${number}, with ${parts.length === 1 ? "page" : "pages"} ${parts.map((part) => part.page).join(", ")}`}
        className={`absolute inset-0 size-full ${side.colour ? "" : "grayscale"}`}
      />
      {side.code && (
        <p
          className="absolute -translate-x-1/2 -translate-y-1/2 text-[0.5rem] leading-none whitespace-nowrap"
          style={{ left: `${(side.code.x / side.width) * 100}%`, top: `${(side.code.y / side.height) * 100}%` }}
        >
          YOUR CODE · {number}/{total}
        </p>
      )}
      {missing ? (
        <Note>Choose your file again to see it here. It will not be uploaded twice.</Note>
      ) : ready && !drawn.ok ? (
        <Note>This page could not be shown. Save the file as a new PDF, then choose it again.</Note>
      ) : null}
    </div>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="absolute inset-0 grid place-items-center bg-white p-6 text-center font-medium text-warn">{children}</p>;
}

function Move({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="min-h-12 min-w-20 rounded-md border-2 border-board bg-white font-semibold text-board disabled:border-rule disabled:text-quiet"
    >
      {label}
    </button>
  );
}
