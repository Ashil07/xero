"use client";

export default function ShopError() {
  return (
    <main className="mx-auto max-w-md px-5 py-10">
      <h1 className="text-2xl font-bold">This page did not load</h1>
      <p className="mt-2">Check your internet, then try again. If it still does not load, ask at the counter.</p>
      <button type="button" onClick={() => window.location.reload()} className="mt-5 rounded-md bg-board px-5 py-3 font-semibold text-white">
        Try again
      </button>
    </main>
  );
}
