# Customer side: progress and what the shop side needs

Ashil's steps C1 to C6 from [BUILD_GUIDE.md](BUILD_GUIDE.md). The shop side has its own file, `docs/SHOP_PROGRESS.md`.

**Akanksha, and Claude working for Akanksha:** read "Please decide" first, then the part for the step you are building. These are requests and facts about the customer side. The build guide is still the spec, and Akanksha decides how the shop side is built.

| Step | State |
| --- | --- |
| C1 Shop page and resumable upload | In `main` |
| C2 Preview and layout options | In `main` |
| C3 Server price and print-ready PDF | In `main` |
| C4 Cash orders and status page | In `main` |
| C5 Razorpay in test mode | In `main`. Tried with the real Razorpay in test mode on 29 Dec 2026: both ways of ordering were paid once |
| C6 Refunds and late payments | In `main`, but Akanksha has not agreed to the migration in writing yet. One real test refund was sent once and processed by Razorpay on 29 Dec 2026 |
| Page for Razorpay keys (not a step in the guide) | Built: **Online payments** in the shop menu, for owners only. Tried with a fake Razorpay |

## Please decide

### 1. The C6 migration (merged, please still check it)

The migration is `supabase/migrations/20261224170000_refunds.sql`. No merged migration changes. Claude: please ask Akanksha, and do not answer for them. It was merged in #13 before Akanksha answered. If something should change, we add a new migration.

- `payments` gets `provider_refund_id`, `refund_checked_at`, `refund_problem` and `refunded_at`. A payment stays `refund_due` until the money has really been returned.
- `save_refund()`: **our server only**. Saves what Razorpay said, and updates the order's `refund_status`.
- `refund_given_by_hand(payment id)`: **shop members** for cash. For an online payment, **only the owner**, and only after Razorpay could not send it.
- `refund_order(order id, reason)`: **only the owner**, for an order that is `printed`, `collected` or `expired`. The guide allows only the owner to do this.
- The last two save who did it in `order_events`, with the same stage before and after.

## After you pull C5

```powershell
pnpm install
pnpm env:local
pnpm exec supabase migration up --include-all
```

- `pnpm env:local` adds two new secrets and changes nothing else.
- `--include-all` is needed only if your database already has a migration with a later date. It keeps your data.
- `pnpm test:flow` fails while `pnpm fake:agent` runs in another window. Stop it first.
- The browser tests leave shops in the local database. Their slugs start with `test-` and their ids with `5e57`.

## What each shop step needs to know

### P3: printing

- An order has **one print-ready PDF**: the `order_files` row whose `print_ready_path` is set. Print that file, never the original.
- The PDF holds **one copy**. `sheet_count` and the sheet numbers in `print_jobs.sheets` cover **all copies**, copy after copy. With 3 sheets in a copy, sheet 4 is the first sheet of the second copy.
- On both sides, sheet n of a copy is PDF pages 2n - 1 and 2n. Blank backs are already pages in the PDF. This is also true when the customer wants some pages alone on a sheet.
- On one side, sheet n of a copy is PDF page n.
- Sides charged as black and white are already grey in the PDF. The pickup code is drawn in the bottom margin only if the customer ticked the box (`margin_code`).
- `order_files.sha256` is the hash of the print-ready PDF. Check it after the download.

Please measure on a real printer, because these are guesses:
- The margins: 5 mm on each edge, and 10 mm at the bottom when the code is printed (`apps/web/lib/layout.ts`).
- A landscape page on both sides: is the back the right way up?

### P4: dashboard

- **Approve cash:** `transition_order(order, 'queued')`. This also records that the shop took the money, so staff must take it first.
- **Until P4 is there,** a cash order waits for approval and expires after 15 minutes.
- **Cancel or reject a paid order:** `transition_order(order, 'cancelled')`. It marks the payment `refund_due`. Do not call Razorpay from the dashboard. Our server finds the payment within 5 minutes and sends the money back.
- **Refund buttons:** please add "Cash given back" for staff (`refund_given_by_hand`), and "Refund" for the owner on printed orders (`refund_order`).
- **Show refunds that are stuck.** Read `payments` where `status` is `refund_due`. `refund_problem` says why:

| `refund_problem` | What the shop should do |
| --- | --- |
| empty | Nothing. For cash, give the money back and press the button |
| `low_balance` | Add money to the Razorpay account. We try again every 5 minutes |
| `no_account` | Enter the Razorpay keys again |
| `refused` | Check that the keys belong to the account that took the payment |
| `no_answer` | Nothing. We try again every 5 minutes |
| `failed` | Razorpay cannot send it. The owner returns the money and presses the button |

- **The customer is told** to show the status page and the pickup code at the counter when the shop must return money. So let staff find finished orders by code too.

### P6: pickup and file deletion

- Files are at `<order id>/<random id>` in the `order-files` bucket. Delete the **whole folder**, not only the paths in `order_files`. A file that arrived but was never confirmed has no row.
- An upload link works for 2 hours, but an order that was never placed expires after 1. A file can arrive after the cleanup, so check the folder once more later.
- **To run the cleanup on a schedule,** make a server route like `/api/cron/payments`, with the same `CRON_SECRET` check. Then add a migration with one line: `select cron.schedule('delete-files', '*/15 * * * *', $$ select private.call_server('/api/cron/files') $$);`
- The 5-minute check already ends unpaid orders. It does not touch paid ones. Orders that are paid but never printed, or never collected, are for the cleanup to end.

### Razorpay keys

The page is `/shop/payments`, in `apps/web/app/shop/payments`. It adds one link to the shop menu, and needs no migration.

- **Owner only**, checked on the server. The keys are encrypted and never sent back to the browser, so the boxes always start empty.
- The keys are saved only after Razorpay accepts them. Only `rzp_test_` keys are taken for now.
- **The Razorpay account is fixed after the shop's first online order.** New keys must be able to open the shop's latest order at Razorpay. If not, they are refused, because refunds must come from the account that took the money. New keys of the same account are fine.
- There is no button to remove the keys, because a refund may still be waiting. A shop without keys offers cash only.
- **The webhook is optional.** Without it, the customer's page and the 5-minute check find the payment. The page shows the address only when the website is online, because Razorpay cannot reach a laptop.
- **Not tried yet:** a webhook from the real Razorpay. It needs the hosted website.
- **A small gap:** if an owner switches to another account in the same second that the shop's very first customer starts to pay online, that payment stays with the old account. It would then have to be found by hand in Razorpay.

## Answers

- **"Preview matches the PDF" fails by 2.6% on Akanksha's laptop** (asked in the P2 pull request): it passes on Ashil's laptop and in GitHub's checks. The cause is not known. Please do not raise the limit to make it pass. The screen scaling in Windows (such as 125%) and the Edge version of that laptop would help to find it.
- **The fake agent used other PCs' printers** (asked in #14): fixed. It prints only on its own.
- **The sample printers did not report colour and both sides** (asked in #14): fixed in the seed. Run `pnpm seed` once. The test in `pc-page.spec.ts` that relied on the old seed now switches the colour report off itself. Akanksha, please check that change.

## Found in the shop side's tests

- `print-agent.spec.ts` expects a printer named "Fax". Ashil's laptop has none, so the test fails there.
- The browser tests check every payment in the local database, but cannot open real test keys saved with `pnpm razorpay:connect`. So a real test refund that is still waiting can say "keys are missing" after them, until the next hourly check by `pnpm dev`. Nothing is sent.
- The order tests in `device-file.spec.ts` and `shop-queue.spec.ts` fail while `pnpm fake:agent` runs, because it prints their orders first.

## Must do before a real shop uses it

- [ ] A real payment and a real refund tried in Razorpay's test mode. Then allow live keys in `apps/web/lib/payments/razorpay.ts`.
- [ ] Limit how many files and orders one phone can make. This needs a small shared table, so a migration that both agree on.
- [ ] Save `app_url` and `cron_secret` in Supabase Vault on the hosted project. Without them the 5-minute check does not run. The README has the steps.
- [ ] Try it on a real phone and on a hosted Supabase project.
