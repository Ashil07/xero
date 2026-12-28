// Runs once before all the flow tests, which start at the same time and all need the sample shop.
import { seed } from "./seed.ts";

export async function setup() {
  await seed();
}
