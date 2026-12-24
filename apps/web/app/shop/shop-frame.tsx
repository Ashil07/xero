import Link from "next/link";
import type { Member } from "@/lib/shop-access";
import { signOut } from "./login/actions";

/** The heading and menu on every shop page. Owner-only links are hidden from staff, and the pages check again. */
export function ShopFrame({ member, children }: { member: Member; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl p-6">
      <header className="border-b border-rule pb-4 print:hidden">
        <p className="text-2xl font-semibold">{member.shopName}</p>
        <p className="text-quiet">Signed in as {member.role === "owner" ? "owner" : "staff"}</p>
        <nav className="mt-3 flex flex-wrap items-center gap-4">
          <Link href="/shop" className="underline">
            Dashboard
          </Link>
          {member.role === "owner" && (
            <>
              <Link href="/shop/settings" className="underline">
                Settings
              </Link>
              <Link href="/shop/rates" className="underline">
                Rates
              </Link>
            </>
          )}
          <Link href="/shop/pc" className="underline">
            PC and printers
          </Link>
          <Link href="/shop/poster" className="underline">
            QR poster
          </Link>
          <form action={signOut} className="ml-auto">
            <button type="submit" className="rounded border border-rule px-3 py-1">
              Sign out
            </button>
          </form>
        </nav>
      </header>
      <main className="pt-6">{children}</main>
    </div>
  );
}
