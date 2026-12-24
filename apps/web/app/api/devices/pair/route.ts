import { randomBytes } from "node:crypto";
import { CODE_REFUSED, hashPairingCode, readPairingCode } from "@/lib/pairing";
import { serverDb, supabaseUrl } from "@/lib/server-db";
import { publishableKey } from "@/lib/shop-auth";

// The shop's PC sends its one-time code here and gets its own login back.
// That login can only see this shop, and only through the database's access rules. The PC never gets the server's key.
// Anyone can reach this address. Limits on repeated tries are still to be added (see the P2 pull request).

const noStore = { "cache-control": "no-store" };
const refused = () => Response.json({ error: CODE_REFUSED }, { status: 400, headers: noStore });
const failed = () =>
  Response.json(
    { error: "Could not pair the PC. Check the internet connection and try again. The code works for 10 minutes." },
    { status: 503, headers: noStore },
  );

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return refused();
  }
  const code = readPairingCode((body as { code?: unknown } | null)?.code);
  if (!code) return refused();
  const hash = hashPairingCode(code);

  const db = serverDb();
  const { data: device, error } = await db
    .from("devices")
    .select("id, name, shops (name)")
    .eq("pairing_code_hash", hash)
    .is("paired_at", null)
    .is("revoked_at", null)
    .gt("pairing_expires_at", new Date().toISOString())
    .maybeSingle();
  if (error) return failed();
  // A login is made only after the code matches, so wrong guesses cannot fill up the login list.
  if (!device) return refused();

  const email = `pc-${device.id}-${randomBytes(4).toString("hex")}@devices.invalid`;
  const password = randomBytes(32).toString("base64url");
  const made = await db.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { device_id: device.id } });
  if (made.error) return failed();
  const userId = made.data.user.id;

  // Claims the code only if it is still unused. If two PCs send the same code at once, only one gets through.
  const claimed = await db
    .from("devices")
    .update({ user_id: userId, paired_at: new Date().toISOString(), pairing_code_hash: null, pairing_expires_at: null })
    .eq("id", device.id)
    .eq("pairing_code_hash", hash)
    .is("paired_at", null)
    .is("revoked_at", null)
    .select("id");
  if (claimed.error || claimed.data.length !== 1) {
    await db.auth.admin.deleteUser(userId);
    return claimed.error ? failed() : refused();
  }

  const shop = device.shops as unknown as { name: string } | null;
  // The public address and key are safe to give out: the database's access rules still apply to the PC.
  return Response.json(
    { email, password, deviceName: device.name, shopName: shop?.name ?? "", supabaseUrl: supabaseUrl(), publishableKey: publishableKey() },
    { headers: noStore },
  );
}
