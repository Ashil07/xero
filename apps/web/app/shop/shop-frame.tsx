import type { Member } from "@/lib/shop-access";
import { signOut } from "./login/actions";
import { ShopMenu } from "./shop-menu";

type Props = {
  member: Member;
  children: React.ReactNode;
  /** The dashboard uses the whole screen. Forms are easier to read in a narrow column. */
  wide?: boolean;
};

/** The signboard and menu on every shop page. Owner-only links are hidden from staff, and the pages check again. */
export function ShopFrame({ member, children, wide = false }: Props) {
  return (
    <div className="shop">
      <header className="bg-board text-white print:hidden">
        <div className="mx-auto max-w-7xl px-4 pt-4 sm:px-6">
          <div className="mb-3 flex items-start justify-between gap-4">
            <p className="min-w-0 text-2xl leading-tight font-bold break-words sm:text-3xl">{member.shopName}</p>
            <form action={signOut} className="flex shrink-0 items-center gap-3">
              <span className="hidden sm:inline">Signed in as {member.role === "owner" ? "owner" : "staff"}</span>
              <button type="submit" className="min-h-11 rounded-md border border-white px-3 font-semibold outline-white hover:bg-white hover:text-board">
                Sign out
              </button>
            </form>
          </div>
          <ShopMenu isOwner={member.role === "owner"} />
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 print:p-0">{wide ? children : <div className="max-w-2xl">{children}</div>}</main>
    </div>
  );
}
