// pnpm fake:agent [--once] [--fail | --unsure]
// Keeps printing until you press Ctrl+C. --once stops when nothing is waiting.
import { parseArgs } from "node:util";
import { printNextJobs, type Outcome } from "./agent.ts";
import { loginAs, must } from "./local.ts";

const { values: args } = parseArgs({
  options: { once: { type: "boolean" }, fail: { type: "boolean" }, unsure: { type: "boolean" } },
});
const outcome: Outcome = args.fail ? "failed" : args.unsure ? "unsure" : "printed";

const pc = await loginAs("device");
let lastSeen = 0;
console.log("Fake agent is running. No paper is used.");
for (;;) {
  if (Date.now() - lastSeen > 60_000) {
    must(await pc.rpc("device_heartbeat"));
    lastSeen = Date.now();
  }
  const jobs = await printNextJobs(pc, outcome, 200);
  for (const job of jobs) console.log(`${job.printer}: ${job.sheets.length} sheets, ${job.outcome} (order ${job.order_id})`);
  if (jobs.length > 0) continue;
  if (args.once) break;
  await new Promise((resolve) => setTimeout(resolve, 2000));
}
await pc.auth.signOut({ scope: "local" });
