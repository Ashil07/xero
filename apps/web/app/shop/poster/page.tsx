import type { Metadata } from "next";
import { headers } from "next/headers";
import QRCode from "qrcode";
import { APP_NAME } from "@print-shop/shared";
import { pageMember } from "@/lib/shop-member";
import { DOMAIN_IS_FINAL, shopPageUrl } from "@/lib/shop-poster";
import { ShopFrame } from "../shop-frame";
import { PrintButton } from "./print-button";

export const metadata: Metadata = { title: `QR poster | ${APP_NAME}` };

// Staff may print it too: the QR only holds the shop's public page address.
export default async function PosterPage() {
  const { member } = await pageMember("member");
  const requestHeaders = await headers();
  const openedOn = `${requestHeaders.get("x-forwarded-proto") ?? "http"}://${requestHeaders.get("host")}`;
  const url = shopPageUrl(process.env.NEXT_PUBLIC_SITE_URL, openedOn, member.shopSlug);

  if (!url) {
    return (
      <ShopFrame member={member}>
        <p role="alert" className="text-bad">
          The poster cannot be made because the site address is wrong. Set NEXT_PUBLIC_SITE_URL to an address like
          https://example.com, then reload this page.
        </p>
      </ShopFrame>
    );
  }
  // The SVG is made here from our own address, so it is safe to put in the page.
  const qr = await QRCode.toString(url, { type: "svg", errorCorrectionLevel: "M", margin: 2 });

  return (
    <ShopFrame member={member}>
      <div className="print:hidden">
        <h1 className="text-xl font-semibold">QR poster</h1>
        {!DOMAIN_IS_FINAL && (
          <p role="alert" className="mt-3 rounded border border-warn p-3 text-warn">
            Do not print this for the wall yet. The app&apos;s web address is not final, and a poster with the wrong address would need
            replacing.
          </p>
        )}
        <div className="mt-4">
          <PrintButton />
        </div>
      </div>

      <section className="mx-auto mt-8 max-w-md border-2 border-board p-8 text-center print:mt-0 print:border-0">
        <p className="text-4xl font-bold text-balance break-words">{member.shopName}</p>
        <p className="mt-4 text-2xl font-semibold">Scan to print</p>
        <p className="mt-1 text-lg">Upload your file, choose settings and pay. No app needed.</p>
        <div className="mx-auto mt-6 w-72" role="img" aria-label={`QR code for ${url}`} dangerouslySetInnerHTML={{ __html: qr }} />
        <p className="mt-4 break-all text-quiet">{url}</p>
        <p className="mt-6 text-sm text-quiet">{APP_NAME}</p>
      </section>
    </ShopFrame>
  );
}
