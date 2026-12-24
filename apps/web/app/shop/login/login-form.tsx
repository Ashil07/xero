"use client";

import { useActionState } from "react";
import { signIn } from "./actions";

export function LoginForm() {
  const [state, action, pending] = useActionState(signIn, null);

  return (
    <form action={action} className="mt-6 space-y-4">
      <label className="block">
        <span className="font-medium">Email</span>
        <input name="email" type="email" autoComplete="username" required className="mt-1 w-full rounded border border-rule p-3" />
      </label>
      <label className="block">
        <span className="font-medium">Password</span>
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className="mt-1 w-full rounded border border-rule p-3"
        />
      </label>
      {state?.error && (
        <p role="alert" className="text-bad">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={pending} className="w-full rounded bg-board p-3 font-semibold text-white disabled:opacity-60">
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
