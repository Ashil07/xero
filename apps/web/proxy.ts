import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";

// Runs only for /shop pages (see "matcher" below), so customer pages under /s/ are never touched.
// It keeps the shop member's login fresh and sends signed-out visitors to the login page.
// This is only a shortcut: every page and every save checks the login and role again on the server.

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const db = createServerClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      },
    },
  });

  // Checks the login, and refreshes it if it is about to run out.
  const { data } = await db.auth.getClaims();
  if (!data?.claims && request.nextUrl.pathname !== "/shop/login") {
    const toLogin = NextResponse.redirect(new URL("/shop/login", request.url));
    // Keep any cookie changes, such as clearing a login that ran out.
    for (const cookie of response.cookies.getAll()) toLogin.cookies.set(cookie);
    return toLogin;
  }
  return response;
}

export const config = { matcher: ["/shop/:path*"] };

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing. See .env.example.`);
  return value;
}
