import { isPrinterProblem } from "@print-shop/shared";
import { checkPrinterChoice, toPrinterRow, untickedMessage } from "@/lib/printer-use";
import { notSaved, readSave } from "@/lib/save-request";
import { saveMember } from "@/lib/shop-member";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The owner chooses what one printer is used for. Uses the owner's own login, so the database's rules apply too. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const save = await readSave(request);
  if (save instanceof Response) return save;
  const who = await saveMember("owner");
  if (who instanceof Response) return who;

  const { id } = await params;
  const notFound = Response.json({ error: "This printer is not part of your shop. Reload the page." }, { status: 404 });
  if (!UUID.test(id)) return notFound;

  const { data: printer, error } = await who.db
    .from("printers")
    .select("problem, windows_colour, windows_double_sided, can_bw, can_colour, can_double_sided")
    .eq("id", id)
    .eq("shop_id", who.member.shopId)
    .maybeSingle();
  if (error) return notSaved();
  if (!printer) return notFound;

  const choice = checkPrinterChoice(save.body, {
    problem: isPrinterProblem(printer.problem) ? printer.problem : null,
    windowsColour: printer.windows_colour,
    windowsDoubleSided: printer.windows_double_sided,
    saved: { bw: printer.can_bw, colour: printer.can_colour, doubleSided: printer.can_double_sided },
  });
  if (!choice.ok) return Response.json({ error: choice.error }, { status: 400 });

  const saved = await who.db.from("printers").update(toPrinterRow(choice.value)).eq("id", id).eq("shop_id", who.member.shopId).select("id");
  // 23514: the database refused to switch on a printer that can never print, in case the PC reported it meanwhile.
  if (saved.error?.code === "23514") return Response.json({ error: "This printer cannot print paper orders, so it cannot be switched on." }, { status: 400 });
  if (saved.error) return notSaved();
  if (saved.data.length !== 1) return notFound;
  return Response.json({ saved: true, unticked: choice.unticked, message: untickedMessage(choice.unticked) });
}
