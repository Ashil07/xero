// The real-printer switch: lets a developer's copy print on real printers, named one by one.
// Off unless PRINT_AGENT_REAL_PRINTERS is set. Without it, a developer's copy prints only on test printers.
// The installed program ignores it: there, every real printer the owner switches on prints.
//
// Example: PRINT_AGENT_REAL_PRINTERS="HP Laser MFP 131 133 135-138"
// Give each printer's exact Windows name. Separate several printers with ";".
// It never makes a printer "test only", and it cannot be used for a printer the test switch also names.

export type RealSwitch =
  | { state: "off" }
  | { state: "on"; printers: ReadonlySet<string> }
  | { state: "ignored"; reason: string }
  | { state: "invalid"; error: string };

export function readRealSwitch(text: string | undefined, where: { isPackaged: boolean; testPrinters: ReadonlySet<string> }): RealSwitch {
  if (text === undefined || text.trim() === "") return { state: "off" };
  if (where.isPackaged) return { state: "ignored", reason: "The installed program prints on every printer the owner switches on." };
  const names = text
    .split(";")
    .map((name) => name.trim())
    .filter(Boolean);
  if (names.length === 0) return { state: "off" };
  const both = names.find((name) => where.testPrinters.has(name));
  if (both) return { state: "invalid", error: `"${both}" is named in both switches. A printer is either a test printer or a real one.` };
  return { state: "on", printers: new Set(names) };
}

/** The real printers a developer's copy may print on. Empty unless the switch is on. */
export function allowedRealPrinters(realSwitch: RealSwitch): ReadonlySet<string> {
  return realSwitch.state === "on" ? realSwitch.printers : new Set();
}
