"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const PAGES = [
  { href: "/shop", name: "Dashboard", ownerOnly: false },
  { href: "/shop/pc", name: "PC and printers", ownerOnly: false },
  { href: "/shop/poster", name: "QR poster", ownerOnly: false },
  { href: "/shop/rates", name: "Rates", ownerOnly: true },
  { href: "/shop/payments", name: "Online payments", ownerOnly: true },
  { href: "/shop/settings", name: "Settings", ownerOnly: true },
];

/** The menu on the signboard. The page you are on is the white one. */
export function ShopMenu({ isOwner }: { isOwner: boolean }) {
  const here = usePathname();
  return (
    <nav aria-label="Shop pages" className="-mx-3 flex flex-wrap pb-2 sm:pb-0">
      {PAGES.filter((page) => isOwner || !page.ownerOnly).map((page) => (
        <Link
          key={page.href}
          href={page.href}
          aria-current={here === page.href ? "page" : undefined}
          className={`flex min-h-11 items-center rounded-md px-3 sm:rounded-b-none font-semibold outline-white ${
            here === page.href ? "bg-white text-board" : "text-white hover:underline"
          }`}
        >
          {page.name}
        </Link>
      ))}
    </nav>
  );
}
