import type { Metadata } from "next";
import { APP_NAME, isPrinterProblem } from "@print-shop/shared";
import { pageMember } from "@/lib/shop-member";
import { ShopFrame } from "../shop-frame";
import { PcList, type PcDevice, type PcPrinter } from "./pc-list";

export const metadata: Metadata = { title: `PC and printers | ${APP_NAME}` };
// Always fresh: this page shows whether the PC is online.
export const dynamic = "force-dynamic";

export default async function PcPage() {
  const { db, member } = await pageMember("member");
  const now = new Date();
  const [devices, printers] = await Promise.all([
    db
      .from("devices")
      .select("id, name, paired_at, pairing_expires_at, last_seen_at")
      .eq("shop_id", member.shopId)
      .is("revoked_at", null)
      .order("created_at"),
    db
      .from("printers")
      .select("id, device_id, windows_name, enabled, can_bw, can_colour, can_double_sided, windows_colour, windows_double_sided, problem, test_only")
      .eq("shop_id", member.shopId)
      .order("windows_name"),
  ]);
  const failed = devices.error ?? printers.error;
  if (failed) throw new Error(`Could not read the shop's PCs (${failed.code}).`);

  const pcs: PcDevice[] = devices.data!
    // A code that ran out unused is tidied up the next time the owner makes one.
    .filter((device) => device.paired_at !== null || Date.parse(device.pairing_expires_at ?? "") > now.getTime())
    .map((device) => ({
      id: device.id,
      name: device.name,
      paired: device.paired_at !== null,
      codeExpiresAt: device.pairing_expires_at,
      lastSeenAt: device.last_seen_at,
    }));
  const pcIds = new Set(pcs.map((pc) => pc.id));
  const list: PcPrinter[] = printers.data!
    .filter((printer) => pcIds.has(printer.device_id))
    .map((printer) => ({
      id: printer.id,
      deviceId: printer.device_id,
      name: printer.windows_name,
      enabled: printer.enabled,
      use: { bw: printer.can_bw, colour: printer.can_colour, doubleSided: printer.can_double_sided },
      colour: printer.windows_colour,
      doubleSided: printer.windows_double_sided,
      problem: isPrinterProblem(printer.problem) ? printer.problem : null,
      testOnly: printer.test_only,
    }));

  return (
    <ShopFrame member={member}>
      <h1 className="text-xl font-semibold">PC and printers</h1>
      <p className="mt-1 text-quiet">The shop&apos;s PC prints the orders. Customers can pay online only while it is online.</p>
      <PcList serverNow={now.getTime()} isOwner={member.role === "owner"} pcs={pcs} printers={list} />
    </ShopFrame>
  );
}
