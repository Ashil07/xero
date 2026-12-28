"use client";

import { useActionState } from "react";
import { signIn } from "./actions";

export function LoginForm() {
  const [state, action, pending] = useActionState(signIn, null);

  return (
    <form action={action} className="mt-6 space-y-4">
      <label className="block">
        <span className="font-medium">Email</span>
        <input name="email" type="email" autoComplete="username" required className="field mt-1 w-full" />
      </label>
      <label className="block">
        <span className="font-medium">Password</span>
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className="field mt-1 w-full"
        />
      </label>
      {state?.error && (
        <p role="alert" className="text-bad">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={pending} className="button button-main w-full">
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
