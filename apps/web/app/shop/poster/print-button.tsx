"use client";

export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="rounded bg-board px-5 py-3 font-semibold text-white">
      Print poster
    </button>
  );
}
