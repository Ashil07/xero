import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { APP_NAME } from "@print-shop/shared";
import { findShop } from "@/lib/shops";
import { ShopStatusLines } from "./shop-status-lines";
import { Upload } from "./upload";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const shop = await findShop((await params).slug);
  return { title: shop ? `${shop.name} | ${APP_NAME}` : APP_NAME };
}

export default async function ShopPage({ params }: Props) {
  const shop = await findShop((await params).slug);
  if (!shop) notFound();

  return (
    <main className="mx-auto min-h-dvh max-w-md">
      <header className="bg-board px-5 pt-10 pb-6 text-white">
        <h1 className="text-3xl leading-tight font-bold text-balance break-words">{shop.name}</h1>
      </header>
      <ShopStatusLines slug={shop.slug} initial={shop.status} />
      <Upload shop={shop.slug} />
    </main>
  );
}
