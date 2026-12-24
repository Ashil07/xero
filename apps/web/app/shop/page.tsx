import { REFUSALS } from "@/lib/shop-access";
import { pageMember } from "@/lib/shop-member";
import { ShopFrame } from "./shop-frame";

type Props = { searchParams: Promise<{ refused?: string }> };

export default async function ShopHome({ searchParams }: Props) {
  const { member } = await pageMember("member");
  const { refused } = await searchParams;

  return (
    <ShopFrame member={member}>
      {refused === "owner-only" && (
        <p role="alert" className="mb-4 rounded border border-warn p-3 text-warn">
          {REFUSALS["owner-only"].message} Ask the owner if something needs changing.
        </p>
      )}
      <h1 className="text-xl font-semibold">Dashboard</h1>
      <p className="mt-2 text-quiet">The order queue will appear here.</p>
    </ShopFrame>
  );
}
