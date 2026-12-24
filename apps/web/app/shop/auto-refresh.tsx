"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Fetches the page again every few seconds, so the shopkeeper sees new orders without reloading. */
export function AutoRefresh({ everyMs }: { everyMs: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), everyMs);
    return () => clearInterval(timer);
  }, [router, everyMs]);
  return null;
}
