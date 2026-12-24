import { redirect } from "next/navigation";
import { memberDb } from "@/lib/shop-auth";
import { signOut } from "./login/actions";

export default async function ShopHome() {
  const db = await memberDb();
  const { data } = await db.auth.getUser();
  if (!data.user) redirect("/shop/login");

  return (
    <main className="mx-auto max-w-md p-6">
      <h1 className="text-2xl font-semibold">Shop</h1>
      <p className="mt-2">You are signed in.</p>
      <form action={signOut} className="mt-6">
        <button type="submit" className="rounded border border-rule px-4 py-2">
          Sign out
        </button>
      </form>
    </main>
  );
}
