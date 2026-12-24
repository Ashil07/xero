"use server";

import { redirect } from "next/navigation";
import { memberDb } from "@/lib/shop-auth";

export type SignInState = { error: string } | null;

export async function signIn(_previous: SignInState, form: FormData): Promise<SignInState> {
  const email = String(form.get("email") ?? "").trim();
  const password = String(form.get("password") ?? "");
  if (!email || !password) return { error: "Enter your email and password." };

  const db = await memberDb();
  const { error } = await db.auth.signInWithPassword({ email, password });
  if (error) {
    if (error.status === 429) return { error: "Too many tries. Wait a minute, then try again." };
    if (error.code === "invalid_credentials") return { error: "Wrong email or password." };
    return { error: "Could not sign in. Check the internet connection and try again." };
  }
  redirect("/shop");
}

export async function signOut(): Promise<void> {
  const db = await memberDb();
  // Only this browser. The owner signing out at home must not sign out the dashboard on the counter PC.
  await db.auth.signOut({ scope: "local" });
  redirect("/shop/login");
}
