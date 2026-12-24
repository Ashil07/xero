/** Shows whole paise as rupees: 2400 is ₹24, 333 is ₹3.33. */
export function rupees(paise: number): string {
  const whole = Math.floor(paise / 100).toLocaleString("en-IN");
  const rest = paise % 100;
  return rest === 0 ? `₹${whole}` : `₹${whole}.${String(rest).padStart(2, "0")}`;
}
