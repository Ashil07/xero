# Xerox shop printing app: Claude Code build guide

Dec 24, 2026 · @Ashil

Ashil builds the customer side, from scanning the QR to an order being `queued`. Akanksha builds the shop side, from `queued` to `collected`. Both work in one repo and share one database.

## Before you start

1. Create one private GitHub repo and give both people admin access.
2. On each laptop, set your own name and email in Git, so commits show the right person: `git config user.name` and `git config user.email`.
3. Install Node.js (current LTS), pnpm and Claude Code. The shop-side laptop must run Windows and have a printer.
4. Create one Supabase project in Mumbai (`ap-south-1`). The region cannot be changed later.
5. Create a Razorpay account and copy the **test mode** keys. No real money moves in test mode.
6. Save this whole guide in the repo as `docs/BUILD_GUIDE.md`. Claude Code reads it from there, so you do not need to paste it again.

Put keys only in `.env.local`. Never paste them into Claude Code or commit them.

## Who runs what, in order

**Only Ashil runs prompt 1.** If both people run it, you get two different databases and folder structures that do not fit together.

1. **Ashil** runs prompt 1, pushes the branch and opens a pull request.
2. **Akanksha** does the print test (step S1) at the same time, in a separate folder on a Windows laptop with the shop’s printer.
3. **Akanksha** reviews and merges Ashil’s pull request.
4. **Both** pull the latest `main`, then run `pnpm install` and `git config core.hooksPath .githooks`.
5. **Akanksha** adds her print test code to the repo on a branch.
6. **Ashil** pastes prompt 2 and **Akanksha** pastes prompt 3.

### If you paste this whole guide into Claude Code

The guide contains several prompts, so always put a message above it that says which one to follow.

Ashil, the first time:

```
Below is our full build guide. Do only this for now:
1. Save it exactly as docs/BUILD_GUIDE.md, without changing or shortening anything.
2. Then follow only "Prompt 1: setup".
Do not start any other prompt.
```

Akanksha, after the setup is merged:

```
This guide is already saved at docs/BUILD_GUIDE.md. Do not save it again or change it.
Setup is already done. Follow only "Prompt 3: shop side".
Do not run any other prompt.
```

### One plan only

Both people use this guide, not the earlier PDF build plan. The PDF differs in places, such as the limit on unpaid cash orders. To change the plan, edit `docs/BUILD_GUIDE.md` through a pull request, so both Claudes follow the same version.

## Prompts to paste

Ashil runs prompt 1 once. After it is merged, each person uses their own prompt.

### Prompt 1: setup (Ashil only)

```
Read docs/BUILD_GUIDE.md completely before doing anything.

First, ask me any questions where the guide is unclear or contradicts itself. Wait for my answers.

Then, on a branch called setup/foundation:
1. Create CLAUDE.md at the repo root with the exact content given in the guide.
2. Create .claude/settings.json and the commit-msg hook given in the guide, and turn the hook on.
3. Do shared steps S2 to S4 from "Build steps", one at a time. Skip S1, the print test. Akanksha is doing it separately.

Make several small commits, one for each working piece, not one big commit. Never add Claude as an author, co-author or contributor.
After each step, run the checks, tell me how to test it myself, and stop until I say continue.
Check the current official docs for Supabase, Razorpay, Next.js and Electron before using their APIs.
```

### Prompt 2: customer side (Ashil)

```
Read CLAUDE.md and docs/BUILD_GUIDE.md. I own the customer side: steps C1 to C6.

Start with the first unfinished C step. Show me a short plan with the files you will change, and wait for my OK.
Work on a branch named customer/<step>-<short-name>.
Do not edit apps/print-agent, the shop dashboard or existing migrations. If you need a change there or in packages/shared, stop and tell me what to ask Akanksha.
Use the fake print agent to test, so I am never waiting for the shop side.
Make several small commits. Never add Claude as an author or co-author.
When the step's "Done when" check passes, tell me how to test it and stop.
```

### Prompt 3: shop side (Akanksha)

```
Read CLAUDE.md and docs/BUILD_GUIDE.md. I own the shop side: steps P1 to P6.

Start with the first unfinished P step. Show me a short plan with the files you will change, and wait for my OK.
Work on a branch named shop/<step>-<short-name>.
Do not edit the customer pages, payment code or existing migrations. If you need a change there or in packages/shared, stop and tell me what to ask Ashil.
Use the fake order script to test, so I am never waiting for the customer side.
Never print to a real printer unless I say so in this session. Use "Microsoft Print to PDF" or a mock.
Make several small commits. Never add Claude as an author or co-author.
When the step's "Done when" check passes, tell me how to test it and stop.
```

For the next step, start a fresh session and paste the same prompt again.

## CLAUDE.md and commit settings

### `CLAUDE.md`

```
# Project
A printing app for Xerox shops in India. Customers scan a shop's QR code, upload a file, choose settings and pay. The shop's Windows PC prints it.
The full spec is docs/BUILD_GUIDE.md. Read the relevant section before each task. If code and spec disagree, stop and ask.

# Goals, in order
1. Nobody loses money.
2. No private file leaks.
3. Every failure has a clear next step.

# Rules that must never break
- Nothing is queued until the server confirms payment or the shopkeeper approves it.
- Never trust a price, page count or payment status sent by the browser.
- Money is stored as whole paise (integers), never decimals.
- One payment belongs to one order and queues it once, even if the webhook repeats.
- After a crash, mark the job unsure. Never reprint automatically.
- Change order and job stages only through the shared database functions.
- Never log file contents, file names, signed links, keys or pickup codes.
- Secret keys stay on the server. The print agent never gets the Supabase secret key.

# Ownership
- Ashil: customer pages, files and pricing, payments.
- Akanksha: apps/print-agent, shop dashboard, queue, pickup, file cleanup.
- Shared: packages/shared, supabase/migrations. Both must agree before these change.
- Never edit a migration that is already merged. Add a new one.

# Git
- Never commit to main. Work on a branch and open a pull request for the other person to review.
- Make multiple small commits. Commit each time one piece works and its checks pass.
- Each commit does one thing. Do not join unrelated changes or save everything for one commit at the end.
- Message format: type(area): what changed. Types: feat, fix, test, docs, refactor, chore.
  Example: feat(customer): show total price before payment
- Commits belong only to the human running the session, using their Git name and email.
- Never add Claude or Anthropic as author, co-author or contributor. No "Co-Authored-By", "Generated with" or session links in commits or pull requests.
- Never change git config user.name or user.email. Never force-push or rewrite shared history.
- Never commit .env files, keys or customers' files.

# How to work
- Plan first, then build one step at a time.
- Write a test for every rule about money, stages, pricing or permissions.
- Before each commit run: pnpm lint, pnpm typecheck, pnpm test.
- Do not add a new library or service without asking.
- Use simple, readable code. Say plainly when something is untested or not working.
```

### `.claude/settings.json`

This turns off Claude’s credit lines in commits and pull requests ([settings reference](https://code.claude.com/docs/en/settings)).

```
{
  "attribution": {
    "commit": "",
    "pr": "",
    "sessionUrl": false
  }
}
```

### `.githooks/commit-msg`

Some users have reported credit lines appearing even with the setting off. This hook blocks such a commit as a backup.

```
#!/bin/sh
if grep -qiE 'co-authored-by:.*(claude|anthropic)|generated with.*claude|claude-session:' "$1"; then
  echo "Commit blocked: remove the Claude credit line from the message."
  exit 1
fi
```

Each person turns it on once, on their own laptop: `git config core.hooksPath .githooks`

## Product spec

### What the first version includes

- **Files:** PDF, JPG and PNG, on A4 paper only.
- **Layout:** 1, 2 or 4 pages per sheet side, rotate, page range, copies, one or both sides. In a both-sides order, chosen pages such as a cover can print alone on their sheet.
- **Colour:** all black and white, all colour, or colour for selected pages.
- **Payment:** Razorpay in test mode first, plus cash. A shop’s own UPI QR is handled like cash.
- **Shop:** dashboard, settings, several printers, queue, pickup code, reprint and refund.

**Do not build yet:** Word files, reorder, crop, pickup time slots, WhatsApp or SMS, customer accounts, Zoho Payments, and printing without internet.

The app name is not decided. Keep it in one constant, `APP_NAME`, set to “Print Shop” for now.

### Customer flow

1. Scan the permanent QR, which opens `/s/<shop-slug>`. No login and no app.
2. See the shop’s name and whether it is open and online.
3. Choose files. Upload starts at once, while they pick settings.
4. See a preview with real margins, and the pickup code if they chose to print it.
5. See the total and expected wait, both worked out by the server. The wait is a rough guess: the sheets ahead on the printer, at 15 a minute.
6. Pay online or choose cash.
7. Get a pickup code such as `K7P4` and a private status page.
8. Show the code at the counter and collect the papers.

### Order stages

| Stage | Meaning | Can move to |
| --- | --- | --- |
| `uploaded` | File received, settings being chosen | `awaiting_payment`, `awaiting_approval`, `expired` |
| `awaiting_payment` | Price locked, online payment not confirmed | `queued`, `scheduled`, `awaiting_approval`, `expired` |
| `awaiting_approval` | Cash not taken yet, or the shop reviews online orders | `queued`, `scheduled`, `cancelled`, `expired` (cash only) |
| `scheduled` | Paid online without a code on the papers, waiting for the shop to accept it at the counter | `queued`, `cancelled`, `expired` |
| `queued` | Ready to print | `printing`, `cancelled` |
| `printing` | At least one job sent to a printer | `printed`, `failed`, `unsure` |
| `printed` | Every job printed, waiting for pickup | `collected`, `queued` (reprint), `expired` |
| `failed` | Known problem, such as a paper jam | `queued` (reprint), `cancelled` |
| `unsure` | PC or program stopped mid-job | `printed` or `queued`, chosen by the shopkeeper |
| `collected`, `cancelled`, `expired` | Finished | Nothing |

Refund status is separate: `none`, `requested`, `done` or `failed`. Every change saves the time and who made it.

### Payment rules

- Each shop uses its own Razorpay account. Money never passes through us.
- Lock the files, settings and price before payment. Any change makes a new order.
- Trust only the signed webhook or a direct check with Razorpay. Check pending payments every 5 minutes.
- A payment that arrives after an order expired is refunded, and the customer is told. If a payment is still on its way when the 15 minutes end, the order waits up to 15 minutes more.
- If the shop is closed or its PC is offline, block new online payments and say so.
- Cash orders print only after the shopkeeper approves. Unpaid ones expire after 15 minutes, and the shopkeeper can pause cash. A closed shop takes no cash orders. If only its PC is offline, cash orders still work and print later. Unpaid online orders also expire after 15 minutes.
- Cancelling or rejecting a paid order starts a full refund, and staff can do this too. Only the shop owner can issue any other refund.
- Before payment, show: wrong settings are the customer’s cost; a jam or bad print is the shop’s.

### Price

The shop sets a rate in paise per printed side for black and white and for colour, with separate rates for both-sides printing. Blank sides are free. Pages chosen to print alone in a both-sides order are charged at the one-side rate. A side counts as colour if any page on it is colour. Cash and online prices are the same.

### Printing rules

- Each printer has its own queue, first come, first served, ordered by the time the job was `queued`.
- Send one job at a time to each printer. Never interrupt one that is printing. The shopkeeper can pause a printer, or mark it busy for 10 minutes for photocopying.
- The shopkeeper sets what each printer handles: black and white, colour, both sides.
- Offer colour only if an online printer supports it.
- Print only the customer’s own pages, and nothing extra, unless the customer ticks **Print my pickup code on my papers**. It is off at first.
- With the code: a small code such as `K7P4 · 3/12` goes in the bottom margin of each printed side. It never covers the customer’s content. A paid online order prints right away.
- Without the code: a paid online order waits in `scheduled`. The shop sees it under **New orders** as already paid, and it prints once the shopkeeper accepts it at the counter.

**Files with both colour and black and white pages:** the shopkeeper chooses one mode in settings.

| Mode | What happens |
| --- | --- |
| `colour_printer` (default) | The whole file prints on the colour printer, in order. The shop can set a different black and white rate for these files |
| `split` | Sheets with any colour go to the colour printer and the rest to the black and white one. The dashboard warns that two piles need merging |

Always split by whole sheets, never between the front and back of one sheet.

### Files and privacy

| Situation | Delete the files |
| --- | --- |
| Papers collected | Immediately |
| Printed but not collected | At closing time the next day, and the order becomes `expired` |
| Uploaded but never paid | After 1 hour |
| Cancelled, or cash order expired | Immediately |
| Paid but never printed | At closing time the next day, with a refund |

Delete the original, the print-ready PDF and the copy on the shop’s PC. The PC deletes its copy as soon as a job prints, and downloads it again for a reprint.

Keep only what accounts and refunds need: order number, page count, settings, amount, payment ID and times. Do not store the file name.

### Slow internet

The app must stay usable at 0.5 Mbps. Load the preview only after a file is chosen, preview from the phone’s own copy, shrink photos before upload, and resume broken uploads and downloads. The shop’s PC downloads the next few jobs early and prints only complete files.

## Technical spec

### Stack

| Part | Use |
| --- | --- |
| Customer page, dashboard and API | Next.js App Router, TypeScript, Tailwind CSS |
| Preview | PDF.js |
| Print-ready PDF and page count | pdf-lib, on the server |
| Database, files, login, live updates | Supabase |
| Payments | Razorpay, behind a `PaymentProvider` interface so Zoho can be added later |
| Print program | Electron with [pdf-to-printer](https://www.npmjs.com/package/pdf-to-printer), Windows only |
| Tests | Vitest and Playwright |
| Hosting | Vercel functions and Supabase, both in Mumbai |

Do not add FastAPI, Redis or MongoDB.

### Folders

```
apps/web                Next.js: customer pages, dashboard, API routes
apps/print-agent        Electron program for the shop's PC
packages/shared         Stage names, types, price rules, validation
supabase/migrations     Database changes
scripts                 Fake orders and fake print agent
docs/BUILD_GUIDE.md     This guide
```

### Database

| Table | Holds |
| --- | --- |
| `shops` | Name, slug, opening hours, online approval, cash on or paused, mixed-file mode |
| `shop_members` | User, shop, role (`owner` or `staff`) |
| `shop_payment_accounts` | Provider and encrypted keys |
| `devices` | Paired PCs and the time each was last seen |
| `printers` | Device, Windows name, what it can do, on or off |
| `rates` | Colour mode, sides, price in paise |
| `orders` | Shop, stage, pickup code, secret status token, locked settings, total, refund status, `pickup_time`, `print_after` |
| `order_files` | Storage path, type, page count, file hash, deleted time |
| `print_jobs` | Order, printer, stage, sheet range, queue time, attempts |
| `payments` | Order, provider, provider IDs (unique), amount, status |
| `payment_events` | Provider event ID (unique), type, result |
| `order_events` | Old stage, new stage, who, when, reason |

Orders and print jobs are separate because one order can use several printers. Print job stages are `queued`, `printing`, `printed`, `failed`, `unsure` and `cancelled`. An order is `printed` only when all its jobs are. If any job is `failed` or `unsure`, the order shows that.

Put these in database functions, so two requests cannot clash:

- `transition_order` allows only the moves in the stage table and writes `order_events`.
- `confirm_payment` records the payment and moves the order in one transaction, once.
- `start_print_job` takes the next job for one printer, so two PCs cannot take the same one.

### Security

- Turn on row-level security for every table. Shop members and devices see only their own shop.
- Customers have no direct database access. They use API routes with a long random status token, never the pickup code or order number.
- The file bucket is private. Uploads use [resumable upload](https://supabase.com/docs/guides/storage/uploads/resumable-uploads) with a signed link for one path. Download links last 5 minutes.
- Each PC is paired with a one-time code and gets its own login, which the owner can cancel.
- Encrypt each shop’s Razorpay keys with a server key. Never return them to the browser.
- Staff cannot change rates, see payment keys or issue refunds, except the automatic refund when they cancel a paid order.
- Limit repeated uploads, order creation and wrong pickup codes.
- Check a file’s real type, not its extension. Starting limits: 25 MB and 200 pages per order.
- Show a clear message for locked or damaged PDFs before payment.

### Scheduled work

Use Supabase Cron, because Vercel’s free plan [runs scheduled jobs only once a day](https://vercel.com/docs/cron-jobs/usage-and-pricing).

- Every 5 minutes: check pending payments, expire orders, retry failed refunds.
- Every 15 minutes: delete files that are due.

Protect these routes with a secret, and make them safe to run twice.

### Print program

1. Listen for new jobs with Supabase Realtime, and also check once a minute.
2. Send a sign of life every minute. The shop counts as offline after 3 minutes without one.
3. Download the next 3 jobs early, and check each file’s hash.
4. Save “about to print” on the PC, set the job to `printing`, then send it to Windows.
5. Watch the Windows queue. Mark `printed` when the job leaves it without an error.
6. After a restart, mark any job that was mid-print as `unsure`.
7. If the internet drops, save results on the PC and send them later.

Within one mixed file, send sheets in order as separate black and white or colour parts, so black and white pages really print that way. `printed` means Windows finished the job, not that paper surely came out, so always offer “reprint from page”.

## Build steps

Finish the shared steps first. After that, the two sides run at the same time.

### Shared (S1 Akanksha, S2 to S4 Ashil)

| Step | Build | Done when |
| --- | --- | --- |
| S1 | Akanksha: small command that prints one PDF through pdf-to-printer | A real shop printer prints it correctly in black and white, both sides, and colour if it has it |
| S2 | Repo folders, lint, type check, tests, GitHub checks | All checks pass on a pull request |
| S3 | Database, security rules, stage functions, shared types and price rules | Tests prove that wrong stage moves and cross-shop access fail |
| S4 | Sample shop, fake order script, fake print agent | Each side can run the full flow without the other |

### Customer side (Ashil)

| Step | Build | Done when |
| --- | --- | --- |
| C1 | Shop page and resumable upload | A 20 MB PDF continues after the internet drops |
| C2 | Preview and layout options | Preview matches the final PDF for 1, 2 and 4 pages per side |
| C3 | Server price, print-ready PDF | Changing the price in the browser has no effect |
| C4 | Cash orders and customer status page | An approved cash order reaches the fake print agent |
| C5 | Razorpay in test mode, webhook, pending check | Repeated, late and missing webhooks all queue the order exactly once |
| C6 | Refunds and late payments | A payment after expiry is refunded once |

### Shop side (Akanksha)

Before each step, read [CUSTOMER_PROGRESS.md](CUSTOMER_PROGRESS.md). It says what the customer side needs from that step, and what still needs a decision.

| Step | Build | Done when |
| --- | --- | --- |
| P1 | Login, roles, shop settings, rates, QR poster | Staff cannot open owner-only settings |
| P2 | Pair the PC, list its printers, sign of life | Unplugging the internet shows the shop as offline within 3 minutes |
| P3 | Queue and printing on one printer | Ten fake orders print once each, in order |
| P4 | Dashboard: approve, pause, busy for 10 minutes, cancel, reprint from page | A cash order prints only after approval |
| P5 | Crash handling, several printers, mixed files | Killing the program mid-print gives `unsure` and no reprint |
| P6 | Pickup code and file deletion | Collected orders have no files left on the server or PC |

### Join the two sides

| Step | Build | Done when |
| --- | --- | --- |
| J1 | Replace both fakes with the real parts. Try this after C4 and P4, then again at the end | A phone order prints on a real printer |
| J2 | Run every test in the next section | All pass, with results written in `docs/TEST_RESULTS.md` |
| J3 | Installer for the shop PC and a one-page guide for the shopkeeper | Someone new can set it up using only the guide |

## Tests before the pilot

| Test | Must happen |
| --- | --- |
| Internet off while orders wait | Orders stay safe and print after it returns |
| PC switched off mid-print | Job becomes `unsure`; nothing reprints by itself |
| Paper runs out mid-job | Shopkeeper can continue from the missing page |
| Customer pays, then closes the page | Order prints once |
| Webhook sent twice | Order prints once |
| Webhook blocked | The 5-minute check finds the payment |
| Price changed in the browser | Server ignores it |
| Ten orders, half with the code on the papers | With the code, every page can be matched to its order. Without it, nothing prints before the shop accepts it |
| Locked, damaged or 1,000-page PDF | Clear message before payment |
| One shop’s login asks for another shop’s order | Refused |
| Colour printer off | Colour is not offered; black and white continues |
| Mixed file in both modes | Right pages, right order, right price |
| Connection slowed to 0.5 Mbps | The full order still works |

## Still open

These do not block the build, but settle them before real customers use the app.

- ☐ App name and domain. The wall QR depends on the domain, so do not print posters until it is final.
- ☐ Pilot shop, its printers and its Windows version.
- ☐ Zoho Payments’ reply on shops without GST and connecting each shop’s own account.
- ☐ Refund for customers who never collect.
- ☐ Paid hosting plans, privacy policy and a check of what the DPDP Act requires.
- ☐ Licences of bundled software. pdf-to-printer includes SumatraPDF, so check its terms before selling the program.

The 15-minute expiry, 25 MB and 200-page limits are starting values. Adjust them after the pilot.
