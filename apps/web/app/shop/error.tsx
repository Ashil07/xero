"use client";

export default function ShopError({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto max-w-md p-6">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="mt-2">This page could not load. Check the internet connection, then try again.</p>
      <button type="button" onClick={reset} className="mt-4 rounded bg-board px-4 py-2 font-semibold text-white">
        Try again
      </button>
    </main>
  );
}
