// Mixed files, with some colour and some black and white sheets. No database here, so it is easy to test.

/**
 * In "split" mode, the colour sheets print on the colour printer and the rest on the black and white one.
 * The shopkeeper must then put the two piles together, so the dashboard warns. Null if there is one pile.
 */
export function twoPilesWarning(order: { mixedFileMode: string; colourSheets: number[]; sheetCount: number }): string | null {
  const colour = new Set(order.colourSheets).size;
  if (order.mixedFileMode !== "split" || colour === 0 || colour >= order.sheetCount) return null;
  return "Two piles: the colour sheets print on the colour printer. Put them back between the black and white ones, in order.";
}
