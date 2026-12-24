"use client";

import { useState } from "react";
import { openCheckout } from "@/lib/checkout";
import { hideLink } from "./use-order";

/** For a customer who closed the payment window, or whose payment did not work. */
export function PayNow({ token, onClosed }: { token: string; onClosed: () => void }) {
  const [state, setState] = useState<{ busy: boolean; problem: string | null }>({ busy: false, problem: null });
  const pay = async () => {
    setState({ busy: true, problem: null });
    hideLink(token);
    const { problem } = await openCheckout(token);
    onClosed();
    setState({ busy: false, problem });
  };
  return (
    <>
      {state.problem && <p className="mt-4 font-medium text-bad">{state.problem}</p>}
      <button
        type="button"
        onClick={pay}
        disabled={state.busy}
        className="mt-4 min-h-13 w-full rounded-md bg-board text-lg font-semibold text-white disabled:bg-quiet"
      >
        {state.busy ? "Opening the payment window…" : "Pay now"}
      </button>
    </>
  );
}
