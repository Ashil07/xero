/** The database allows rates up to this many paise (₹10,000) for one printed side. */
export const MAX_RATE_PAISE = 1_000_000;

/**
 * Turns rupees typed by a person, such as "2", "2.5" or "₹2.50", into whole paise (250).
 * Works on the text, not decimals, so nothing is lost to rounding. Returns null for anything else.
 */
export function rupeesToPaise(text: string): number | null {
  const match = /^\s*₹?\s*(\d{1,5})(?:\.(\d{1,2}))?\s*$/.exec(text);
  if (!match) return null;
  const paise = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return paise <= MAX_RATE_PAISE ? paise : null;
}

/** 250 becomes "2.50". */
export function paiseToRupees(paise: number): string {
  return `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, "0")}`;
}

/** Shows whole paise as rupees: 2400 is ₹24, 333 is ₹3.33. */
export function rupees(paise: number): string {
  const whole = Math.floor(paise / 100).toLocaleString("en-IN");
  const rest = paise % 100;
  return rest === 0 ? `₹${whole}` : `₹${whole}.${String(rest).padStart(2, "0")}`;
}
