# Shop side: progress

Akanksha's steps P1 to P6 from [BUILD_GUIDE.md](BUILD_GUIDE.md). Each step has its own branch and pull request.

| Step | Branch | State |
| --- | --- | --- |
| P1 Login, roles, settings, rates, QR poster | `shop/p1-login` | Merged into `main` (#6) |
| P2 Pair the PC, list its printers, sign of life | `shop/p2-pair-pc` | Merged into `main` (#10) |
| P3 Queue and printing on one printer | `shop/p3-queue-printing` | Merged into `main` (#12, and the fixes in #14) |
| P4 Dashboard: approve, pause, busy, cancel, reprint from page, refunds | `shop/p4-dashboard` | Merged into `main` (#15) |
| P5 Crash handling, several printers, mixed files | `shop/p5-crash-printers` | Done, pull request #17 open |
| P6 Pickup code and file deletion | `shop/p6-pickup-files` (from `shop/p5-crash-printers`) | Done, pull request open. Merge #17 first |

## New look for the shop pages (built by Ashil, for Akanksha to review)

Branch `shop/easier-dashboard`. Only how the pages look and are arranged. No rule about money, stages or permissions changed, and there is no migration. The step notes below still use the old names.

- **Dashboard in three groups:** **New orders** (was Waiting for approval), **Printing** (was Queue) and **Ready for pickup**. The pickup code is the largest thing in each order.
- **Needs checking:** failed and unsure orders sit above Printing, so they are not lost among the others.
- **More:** Cancel order, Give money back… and Reprint… for a printed order are behind **More**, so nobody presses them by mistake. For a failed or unsure order, Reprint… still shows at once.
- **Money to give back:** cash is listed one by one. Online refunds that wait for the same reason are folded into one line that opens.
- **Printed orders are read apart from the others.** Before, the page read the newest 50 orders of every stage, so 50 uncollected orders could push an old waiting one off the screen. The newest 12 printed orders show, and the rest are folded away.
- **The browser tab** shows how many new orders wait, like "(2) New orders".
- **PC and printers** says "Last heard from" instead of "Last sign of life".

## Known failures on Akanksha's laptop

Two of Ashil's C2 preview tests fail on this laptop, with or without the shop-side changes (checked on `shop/p1-login`):

- "the preview matches the PDF with 1 on each side": 2.14% different, limit 2%
- "the preview matches the PDF with 2 on each side": 2.58% different, limit 2%

They are left as they are: not changed, not skipped. The P2 notes said "about 2.6%" for both, which was right only for the second.

## For the shopkeeper guide (step J3)

Things the one-page guide for the shopkeeper must say. Found during the hand tests.

- **Close the Windows print queue window after use.** While it is open, it shows small pictures of the pages being printed, so anyone at the counter can see customers' pages. Open it only to check a jam, then close it.
- **Copies come out one after another.** For an order with 2 or more copies, the print queue shows one job at a time. The next copy appears only after the one before has finished. That is normal.

## Printing on a real printer from a developer's copy

A copy of the print program started with `pnpm --filter @print-shop/print-agent start` is a **developer's copy**. It never prints on a real printer by itself. That follows the guide's rule: "Never print to a real printer unless I say so in this session." To print on paper, name the printer in the **real-printer switch** each time you start the program:

```powershell
$env:PRINT_AGENT_REAL_PRINTERS = "HP Laser MFP 131 133 135-138"
pnpm --filter @print-shop/print-agent start
```

- **The exact Windows name.** Copy it from Settings → Bluetooth & devices → Printers & scanners. Separate several printers with `;`.
- **Off unless set.** Without it, a real printer that Windows says is ready shows **"Not used: a developer's copy prints only on test printers, or on real printers named in PRINT_AGENT_REAL_PRINTERS."** in the Print Shop window, and nothing is sent to it.
- **When it is on,** the window says "Real printers allowed: …. Orders for them print on paper." A name Windows does not have is shown as a warning, never ignored.
- **The owner must still switch the printer on** in the dashboard, under PC and printers, and Windows must report it ready.
- **It never makes a printer "Test only".** A printer cannot be named in both switches.
- **The installed program ignores it.** There, every real printer the owner switches on prints, and test printers never do.
- **It lasts only for that PowerShell window.** To stop allowing it: `Remove-Item Env:PRINT_AGENT_REAL_PRINTERS`, or open a new window.
- **The tests always clear it**, so running tests from a window where it is set never prints on a real printer.

**Why order #807 waited (28 Dec):** the print program ran as a developer's copy without this switch, so it skipped the HP without saying so. The window said "Waiting for orders.", and the dashboard said "Waiting for HP…". Both are fixed: the switch exists, and a skipped printer now says why. (`real-printers.test.ts`, `print-settings.test.ts`, `print-queue.test.ts`, `agent.test.ts`, `print-agent.spec.ts`)

**Not done yet: showing this on the dashboard.** The dashboard still says "Waiting for HP…" for such an order, because it cannot see the program's rule. Showing it needs a new "not used by this PC" problem code in the database and in `packages/shared`. Akanksha will ask Ashil first.

## P6: pickup code and file deletion

**Done when:** collected orders have no files left on the server or the PC.

### What works, with tests

- **Collected orders have no files left.** Tested for real (`apps/web/e2e-pc/pickup-printing.spec.ts`):
  1. An order printed on Test Shop Printer, and the PC deleted its copy.
  2. At the counter, the code was typed into **Pickup** and **Collected** pressed.
  3. Then the order's folder in the file store was empty, every file row was marked deleted, and nothing for it was left on the PC.
- **Pickup** on the dashboard (owner and staff):
  - Staff type the code, as the customer shows it. It may be typed in small letters.
  - It shows the order, its sheets and price, and what to do: "Ready. Hand over the papers, then press Collected.", "Still printing.", "Not printed yet." and so on.
  - **Collected** appears only for a printed order. The server checks again that the code belongs to the order.
  - Finished orders are found too, with any money to give back, as Ashil's notes ask. (`pickup.test.ts`, `pickup.spec.ts`)
- **The 15-minute cleanup** (`/api/cron/files`, scheduled by the new migration), following the guide's table:
  - Collected, cancelled or expired: the order's **whole folder** is deleted, including files that arrived but were never confirmed, which have no row. The folders of orders that ended in the last 3 hours are checked again, for a file that arrived late.
  - Printed but not collected: at **closing time the next day**, the order becomes `expired` and its files go.
  - Paid but never sent to a printer: at closing time the next day, the order is cancelled (or expired, if waiting for the customer). Both start the full refund.
  - Failed and unsure orders are never ended or refunded by the cleanup, because some paper may have come out. But their files are deleted at closing time the day after they became failed or unsure. The order stays on the dashboard until someone deals with it, without **Reprint…** and with the reason shown, and a reprint sent directly is refused. (`cleanup-rules.test.ts`, `crash.spec.ts`)
  - An order stuck at `printing`, such as one whose PC died and was never removed, is treated the same way: never ended, but its files go at closing time the day after it started printing.
  - Never touched by the cleanup: paid orders already sent to a printer that are waiting in the queue again, such as a reprint.
  - Uploaded but never paid: Ashil's 5-minute check ends these, and the cleanup then deletes their files.
  - It only runs for our server's secret, and it is safe to run twice. It never logs a file name. (`cleanup-rules.test.ts`, `pickup.spec.ts`, `supabase/tests/file_schedule_test.sql`)
- **"Closing time the next day"** is worked out in India time from the shop's opening hours. It handles shops that close after midnight, and if the shop is closed that day, it is the end of that day.
- **When the next day is a closed day, such as Sunday** (checked after Akanksha asked; `cleanup-rules.test.ts`):
  - Printed on Saturday and not collected: the order is ended (`expired`) and its files deleted at **Sunday midnight**. A customer who comes on Monday finds it ended.
  - Paid on Saturday and never printed: cancelled at Sunday midnight, which starts the full refund, and its files go.
  - Failed, unsure or stuck printing since Saturday: its files go at Sunday midnight, and the order stays on the dashboard.
  - Unpaid orders do not depend on the hours: Ashil's 5-minute check ends them after 15 minutes (an hour if never placed), and the cleanup deletes their files within the next 15 minutes.
  - So files never stay past the night after the next day. A shop that closes after midnight on the next day keeps them until that closing time, during the following night. A day whose opening and closing times are the same counts as closed, as on the shop page. It used to count as open all day and night, which kept files until the morning after.
  - The guide's "closing time the next day" is followed exactly. If Monday collection is wanted after a closed Sunday, that is a change to the guide: please decide with Ashil.
  - All of this runs every 15 minutes, so a file can stay up to 15 minutes past its time. On the hosted project it needs the schedule's secrets in Supabase Vault.

### Not tested yet

- **The clock-based endings for real.** "Printed but not collected" and "paid but never printed" are tested only by giving the rules a later time (`cleanup-rules.test.ts`). The real route ran only with today's orders, which are not due yet.
- **The schedule calling the route.** That needs `app_url` and `cron_secret` in Supabase Vault, which are not set locally. The route was called directly instead.

### Decisions

- **New migration for Ashil:** `supabase/migrations/20261224210000_file_schedule.sql`. It is the one `cron.schedule` line from his notes.
- **Wrong pickup codes are not limited** (agreed with Akanksha). The guide asks to limit wrong pickup codes. Here only signed-in staff type codes, and staff already see every code on the dashboard, so a limit would protect nothing.
- **Failed and unsure orders** never end or refund by themselves (agreed with Akanksha), even though they were paid. Something may have printed, so a full automatic refund could be wrong. They stay on the dashboard for the shopkeeper, and their files go at closing time the next day.
- **The secret check for scheduled routes** is copied into `lib/cron-secret.ts`, so Ashil's payments route was not changed.

### Notes for Ashil

- **Pickup codes:** the guide's Security section asks to "limit wrong pickup codes". The shop side does not, because only signed-in shop staff type codes, and they can already see every code. If customers are ever able to type a pickup code anywhere (on a customer page, or a kiosk), a limit is needed there. That would be a small shared table, like the one for limiting files and orders.
- **The Razorpay keys page** is yours to build (Akanksha's decision). The shop settings page from P1 is under `apps/web/app/shop/settings`, and `pageMember("owner")` and `saveMember("owner")` in `apps/web/lib/shop-member.ts` check the owner.

### Fixes after Akanksha's hand test of P4 to P6

- **Each order shows its details:** pages, copies, one side or both, black and white or how much colour, the amount, and cash or paid online. They appear in the queue and under **Waiting for approval**. A file the cleanup has deleted still counts, so the details stay right afterwards. (`order-details.test.ts`, `dashboard.spec.ts`)
- **Reprint from a side starts empty.** The side box (and the copy box, for more than one copy) starts empty. **Reprint from this side** refuses an empty or wrong number, says what to type, and sends nothing. **Reprint the whole order** is still its own button. (`dashboard-printing.spec.ts`)
- **Giving money back for a cash order** asks "Give ₹… back for order #…? Hand the customer ₹… in cash from the counter, then press Money given back." Only online orders mention Razorpay. (`refunds.test.ts`, `dashboard-printing.spec.ts`)
- **The real state of each printer.** The dashboard said "Printing orders" while the printer was paused in Windows, because it looked only at the dashboard's own Pause and Busy. Now it also shows what the PC last reported from Windows ("Paused in Windows…", "Out of paper…") and "… is offline, so nothing prints" when the PC is offline. The PC reports its printers once a minute, so a pause in Windows shows within about a minute. (`printer-state.test.ts`, `dashboard.spec.ts`)
- **Closed next day, odd hours and stuck orders:** see the Sunday notes above.

### How to test P6 by hand

1. **The main test.** With the program running and Test Shop Printer on, run `pnpm fake:order --online --pages 2` and wait until it shows **Printed**. Note its pickup code. In **Pickup**, type the code and click **Find**, then **Collected**. It says the files are deleted.
   - Check in Supabase Studio (http://127.0.0.1:54323 → Storage → order-files): the order's folder is gone. Check the PC: there is nothing for that order in `%APPDATA%\@print-shop\print-agent\jobs`.
2. **Not ready yet.** Find the code of an order that is still waiting. It says "Not printed yet." and offers no **Collected** button.
3. **Money to give back.** Approve a cash order, cancel it, then find its code in **Pickup**: it says money is being given back.
4. **Failed or unsure with deleted files.** After P5's crash test, an order is unsure. Its files are deleted at closing time the next day. You can see the result now by deleting its folder in Supabase Studio and setting `deleted_at` on its `order_files` rows: the order stays on the dashboard, says it cannot be reprinted, and has no **Reprint…**.
5. **The cleanup.** Cancel an order, then run the cleanup by hand in PowerShell:
   `Invoke-RestMethod -Method Post http://localhost:3000/api/cron/files -Headers @{ Authorization = "Bearer <CRON_SECRET from apps/web/.env.local>" }`
   The cancelled order's folder is gone. Without the right secret it answers 401.

## P5: crash handling, several printers, mixed files

**Done when:** killing the program mid-print gives `unsure` and no reprint.

### What works, with tests

- **Killing the program mid-print gives unsure, and no reprint.** Tested for real (`apps/web/e2e-pc/crash.spec.ts`):
  1. The whole program was killed, with its helper processes, the way a crash or power cut would, while a 40-page job was at Windows.
  2. When started again, it reported the job `unsure` with the reason "The print program stopped while this job was printing."
  3. More than a minute later the job was still `unsure`, and it had been sent to Windows once.
  4. The dashboard shows **Unsure: check the paper**, with **It came out: mark printed** and **Reprint…**.
- **Every interrupted job is caught, not only the one in the PC's own log.** After a restart, the program asks the database which jobs are `printing` on its printers and reports them all `unsure`. That covers a crash between taking a job and saving "about to print". It prints nothing until it has asked. (`print-queue.test.ts`)
- **The saved login survives a crash.** The crash test found that Electron's `safeStorage` lost the login when the program was killed soon after pairing: its key is in a file Chromium writes only now and then. The login is now protected by Windows DPAPI directly, for this Windows user on this PC. That is the same protection, with nothing that can be lost. The login is passed to PowerShell through standard input, never on the command line. (`windows-protect.test.ts`, real DPAPI)
- **A PC removed while printing.** Its job used to stay `printing` for ever. Now our server turns it `unsure` right after the owner removes the PC (`stop_removed_pc`, new migration). Tested for real: kill the program mid-print, then remove the PC on the dashboard. (`supabase/tests/removed_pc_test.sql`, `crash.spec.ts`)
- **Several printers print at the same time.** Each printer has its own loop, so a long job on one does not hold up the others. The PC's log keeps "about to print" for each printer. Saving the log and sending results each happen one at a time, so with several printers every result is sent once. (`print-queue.test.ts`)
- **Mixed files.**
  - On the colour printer ("colour_printer" mode), a file with some colour sheets is sent in order as separate black and white and colour parts, so the black and white sheets really print in black and white, copy after copy. (`print-settings.test.ts`)
  - In "split" mode, the colour sheets and the black and white sheets are two jobs, and the dashboard says "Two piles: … Put them back between the black and white ones, in order." Tested for real. (`apps/web/e2e-pc/mixed-files.spec.ts`)

### Not tested yet

- **Two real printers at once.** This laptop has only one test printer (Test Shop Printer). Two printers at the same time is tested with pretend printers. Adding a second pretend printer to Windows would change this laptop's setup, so it was not done.
- **A real power cut,** as opposed to killing the program. A killed program and a power cut look the same to the program, but Windows' own print queue may behave differently.
- **A PC that never comes back.** If the PC dies mid-print and is never started or removed, its job stays `printing`. The fix is to remove the PC on the dashboard, which makes the job `unsure`.

### Decisions

- **New migration for Ashil:** `supabase/migrations/20261224200000_removed_pc.sql` (`stop_removed_pc`, for our server only).
- **Saved login:** Windows DPAPI instead of Electron `safeStorage` (see above). A login saved by an older copy of the program cannot be read, so such a PC pairs once more. This only affects development PCs.

### How to test P5 by hand

1. **The main test.** With the program paired and Test Shop Printer switched on, pause Test Shop Printer **in Windows** (Printers & scanners → Open print queue → Printer → Pause printing). **Straight away**, run `pnpm fake:order --online --pages 20`. The program checks the printers only once a minute, so it has not noticed the pause yet. It sends the job, which waits in the paused Windows queue, and the dashboard shows **Printing**. (If the program noticed first, it says the printer is paused and sends nothing. Resume, wait a minute, and try again.) Now end the program in Task Manager (Details → electron.exe → End process tree).
   - Start the program again. Within a few seconds the dashboard says **Unsure: check the paper**. Wait two minutes: it is not sent again.
   - Resume the printer in Windows. Then click **It came out: mark printed**, or **Reprint…**.
2. **Removing a PC mid-print.** Repeat step 1, but instead of starting the program again, click **Remove PC** on PC and printers. The order turns **Unsure**.
3. **The login survives.** End the program in Task Manager right after pairing, then start it again. It should not ask for a code.
4. **Split mixed file.** In Settings, choose to split mixed files. Start the program with `$env:PRINT_AGENT_TEST_PRINTERS="Test Shop Printer=colour"`, and tick Colour for it on PC and printers. Run `pnpm fake:order --online --mixed --pages 3`. The dashboard says **Two piles**, and both parts print. Set Settings back afterwards.

## P4: dashboard

**Done when:** a cash order prints only after approval.

### What works, with tests

- **A cash order prints only after approval.** Tested for real: the print program ran for over a minute with a switched-on printer, and the cash order did not print and had no print job. After **Cash taken: print** it printed once. (`apps/web/e2e-pc/dashboard-printing.spec.ts`, and Ashil's `full.flow.ts` at the database level)
- **Waiting for approval** lists cash orders with the price, and when an unapproved one ends.
  - **Cash taken: print** first asks "Have you taken ₹… in cash for order #…?", because approving records the cash payment.
  - **Reject** cancels the order.
  - Owner and staff can both do this. (`apps/web/e2e/dashboard.spec.ts`)
- **Cancel** a queued, failed or waiting-for-the-customer order. For a paid one it warns "The customer gets ₹… back." and marks the payment `refund_due`. As Ashil's notes ask, the dashboard never calls Razorpay: our server sends the money back once C6 is in.
- **Accept: print now** for a paid order waiting in `scheduled` (paid online, and the customer did not want the code on the papers). It is under **New orders** as **Paid online**. **Reject** gives the money back.
- **Reprint**, for printed, failed and unsure orders:
  - The whole order, or from a side. The shopkeeper types the copy and the side: from the code, like the 3 in `K7P4 · 3/12`, or by counting the printed sides if there is no code.
  - It reprints that side's whole sheet and everything after it.
  - The database function `reprint_order` (new migration) keeps only those sheets in the jobs that go back in the queue. A part with nothing left to print stays printed.
  - Tested for real: a jam on side 2 of 3 reprinted sheets 2 and 3 only. (`supabase/tests/reprint_test.sql`, `order-actions.test.ts`, `dashboard-printing.spec.ts`)
- **It came out: mark printed** for an unsure order, when the shopkeeper sees the paper is fine.
- **Printers: Pause or Resume, and Busy for 10 minutes** (for photocopying). Staff can do this too. A job already printing carries on: the program checks only before it starts the next job.
- **Refunds** (C6 is merged now):
  - **Money to give back** lists every payment still to be returned, with what to do for each Razorpay problem, from Ashil's table.
  - **Money given back:** anyone at the shop for cash. For an online payment, only the owner, and only after Razorpay could not send it, so the customer is never paid twice.
  - **Give money back…** for the owner on printed orders. It asks for the reason, which is saved with the order.
  - Tested: listed, given back once (a second press changes nothing), staff refused for online and for printed orders, and the owner refunding a printed order for real. (`refunds.test.ts`, `dashboard.spec.ts`, `dashboard-printing.spec.ts`)
- **A printing order has no buttons**, so nothing interrupts it. Every button goes through `transition_order` or `reprint_order` as the signed-in member, so the database checks the stage and the shop again. A PC or a stranger is refused.

### Not done, and why

- **Finding finished orders by pickup code**, so staff can return money to a customer who shows their code: this comes with the pickup code in P6.
- **The page for Razorpay keys:** Ashil suggests it goes in the shop settings. It is not a step in the guide, and it uses his encryption code, so Akanksha decides first.
- **Pause cash** is in Settings since P1, not a separate dashboard button.

### Decisions

- **New migration for Ashil:** `supabase/migrations/20261224190000_reprint_from.sql` (`reprint_order`).
- **Sides are turned into sheets with Ashil's own layout code** (`layoutSides`), so the numbers match the printed sides exactly, including pages printed alone, such as a cover. If the numbers do not match the order, it says so and offers a whole reprint instead.
- **The real printing tests** (now three) still run on their own: `pnpm --filter @print-shop/web exec playwright test --config playwright.pc.config.ts`.

### How to test P4 by hand

You need the website (`pnpm dev`), and the print program running and paired, with Test Shop Printer switched on (see P3).

1. **The main test.** Run `pnpm fake:order --pages 3`. It is a cash order. It shows under **Waiting for approval**, with the price. Wait two minutes: nothing prints, and the program says "Waiting for orders."
2. Click **Cash taken: print**. Click **Cancel** on the question first: nothing happens. Then click it again and choose **OK**. It prints, and moves to **Printed, waiting for pickup**.
3. **Reprint from a page.** On that order, click **Reprint…**, type side **2** and click **Reprint from this side**. It prints again. In the Windows queue (Test Shop Printer → Open print queue, with the printer paused), you would see only pages 2 to 3.
4. **Reject.** Make another cash order and click **Reject**: it goes away, with no refund.
5. **Cancel a paid order.** Run `pnpm fake:order --online`, pause Test Shop Printer on the dashboard (**Pause**), then click **Cancel order**. The question says the customer gets the money back.
6. **Pause and busy.** With the printer paused, make an online order: it waits ("Test Shop Printer is paused."). Click **Resume**: it prints. Click **Busy for 10 minutes**: new orders wait until then, or until **Not busy any more**.
7. **Unsure.** Do P3's crash test (close the program while a job waits in a paused Windows queue). Then click **It came out: mark printed**, or **Reprint…**.
8. **Refunds.** Approve a cash order, then cancel it: it shows under **Money to give back**. Click **Money given back**. As the owner, on a printed order, click **Give money back…** and type a reason.
9. Sign in as `staff@sample.test`. Staff can do all of the above except **Give money back…**, and except marking an online refund given back.

## P3: queue and printing on one printer

**Done when:** ten fake orders print once each, in order.

### What works, with tests

- **Ten fake orders print once each, in order.** This was tested for real, with the print program, the local database and the Windows print queue on Test Shop Printer, which sends pages to `NUL`. Each order has one job, sent to Windows once (`attempts` 1). Each job started only after the one before had finished, in the order they were queued. Afterwards no copies were left on the PC and no results were waiting. (`apps/web/e2e-pc/queue-printing.spec.ts`)
- **Getting the file.** The PC asks `/api/device/jobs/<id>/file` for a 5-minute link to the job's print-ready PDF, plus its hash. Only a paired PC gets one, and only for its own shop's job that is waiting or printing on one of its printers. The owner, staff, strangers and other PCs are refused. (`apps/web/e2e/device-file.spec.ts`)
- **Only complete, checked files print.** The next 3 jobs download early. A broken download continues from where it stopped. A file whose hash does not match is thrown away and never printed. (`downloads.test.ts`, `print-queue.test.ts`)
- **The order of each print:**
  1. Save "about to print" on the PC.
  2. Send the job to Windows.
  3. Watch the Windows queue until the job has gone.
  4. Report `printed`, or `failed` if Windows showed a problem such as no paper or a jam.
  5. Delete the PC's copy at once.
- **No internet after printing.** The result is kept on the PC and sent later, and nothing more prints until it is sent. (`print-queue.test.ts`)
- **A crash mid-print.** On the next start, that job is reported `unsure` and never sent to Windows again. This is the start of P5. Killing the real program mid-print is tested in P5.
- **Windows refuses a job.** It becomes `failed`, and the program does not try again by itself.
- **Which printers it may use.** A developer's copy prints only on "Test Shop Printer", through the test switch. The installed program prints only on real printers. A printer must also be switched on by the owner, and Windows must report it ready. (`print-settings.test.ts`, `rules.test.ts`)
- **No customer file names on the PC.** Files are named by order number (`order-1042-1b2c3d4e.pdf`), because Windows shows the name in its print queue.
- **Dashboard queue.** It's read only for now: order number, pickup code and stage, updating every 10 seconds. Staff see it too. The buttons come in P4. (`apps/web/e2e/shop-queue.spec.ts`)
- **The PC window** shows "Printing order #… on …" and "Last: order #… printed."

### Not tested yet

- **A real printer on paper.** Only Test Shop Printer, which sends pages nowhere.
- **A real Windows problem, such as no paper or a jam.** The pretend printer never shows one, so this is tested only with a pretend Windows queue.
- **Pulling the cable mid-job,** and resuming a download on a real slow line. Both are tested only with pretend parts.
- **New jobs arriving through Realtime.** Jobs were picked up within seconds in the real test, but there is no test that turns off the once-a-minute check to prove Realtime alone works.
- **Mixed files and several printers** come in P5.

### Decisions

- **No database change and no packages/shared change in P3.**
- **`failed` versus `unsure`.** `failed` means nothing was sent to Windows, or Windows showed a problem. `unsure` means the program stopped mid-job. Neither is ever reprinted by itself.
- **The order of saving.** `start_print_job` picks the job, so "about to print" is saved right after it, before Windows gets anything. The guide puts the save first, but the job is not known until then. If the program stops between the two steps, the database still shows `printing`. P5 will turn such jobs into `unsure` too.
- **The real printing test runs on its own** (`apps/web/playwright.pc.config.ts`, Windows only). Run alongside the other tests, it would take their orders. Run it with:
  `pnpm --filter @print-shop/web exec playwright test --config playwright.pc.config.ts`
- **TypeScript check for the print program:** it may use only TypeScript that Node can run directly (`erasableSyntaxOnly`).
- **Merged in:** the latest `main`, including Ashil's C3 and C4. It merged with no conflicts. The local database was rebuilt (`pnpm db:reset`), because his `20261224130000` migration is dated before the P2 one that was already applied locally. Ashil's print-ready PDF puts sheet n on pages 2n − 1 and 2n when printing both sides, which matches how the program picks pages.

### Question for Akanksha: signing out signs out everywhere

The P1 **Sign out** button ends that login on every browser and phone, not just the one in use. Supabase does this by default. One P3 test clicked it, and that signed out other tests running at the same time. The test no longer signs out. The button still works this way: is that what the shop wants? For example, the owner signing out at home would also sign out the dashboard on the counter PC. Changing it is a one-word change (`scope: "local"`), so it was not changed without asking.

### Fixes after Akanksha's hand test

- **A printer can always be switched off.** "Fake colour" on Sample PC could not be switched off, because it was saved for colour while no PC reports colour for it. Now:
  - A saved feature Windows no longer reports is unticked, with the reason, and the save goes through.
  - Switching off always works.
  - Adding a feature Windows does not report is still refused.
  - (`printer-use.test.ts`, `pc-page.spec.ts`)
- **Orders stuck on an offline PC's printer move.** A job is given a printer when its order is queued. Orders #1574 to #1583 were queued while the only switched-on printers were on the offline Sample PC, so they waited for ever. Now:
  - Another suitable printer may take a job that was **never sent to any printer** (`queued`, `attempts` 0), when its own printer cannot print: its PC silent for 3 minutes or removed, or the printer switched off.
  - A printing or unsure job, or a reprint, never moves.
  - Taking a job is still one step in `start_print_job`, so it prints once.
  - (`supabase/tests/moving_jobs_test.sql`, `e2e-pc/stuck-orders.spec.ts`)
- **The dashboard says why an order waits.** For example: "Sample PC is offline. It will print on Test Shop Printer instead.", or "… No switched-on printer that can print black and white is online. Switch one on in PC and printers, and keep the print program open." (`wait-reason.test.ts`)
- **Sign out ends the login in this browser only.** (`shop-signout.spec.ts`)
- **Every copy prints.** Ashil's notes say the print-ready PDF holds one copy, and the job's sheets count all copies. The program printed the file once, so a 2-copy order came out with 1 copy. Now it sends each copy in turn, waiting for each to leave the Windows queue, picking the right pages of the one-copy PDF for each sheet. So in the Windows print queue, a 2-copy order shows one job at a time: the second copy appears only after the first has finished. If a job's sheets and copies do not add up, it is refused with a reason. (`print-settings.test.ts`, `print-queue.test.ts`)
- **A paused test printer is never used.** The test switch used to clear every problem from a test printer, including "paused in Windows". So the program sent jobs to the paused Test Shop Printer, where they waited for ever. Now it clears only the lasting "does not print on paper". (`test-printers.test.ts`, `agent.test.ts`)
- **A missing file no longer blocks a printer.** A job whose file can never be downloaded is taken and marked failed, with the reason, and nothing reaches Windows. A download that fails because the internet is down still waits.

**New migration for Ashil:** `supabase/migrations/20261224180000_move_waiting_jobs.sql`. It changes `start_print_job` to use the new rule, and adds `next_print_jobs` (what the PC downloads early) and `pc_may_download` (checked by the download route). The inner helpers cannot be called directly, because they skip row rules.

**For Ashil (his files, not changed):**
- `scripts/agent.ts`, the fake agent, asks for every switched-on printer the PC can see, which is every printer in the shop, and calls `start_print_job` on each. So `pnpm test:flow` fails with "printer not found" whenever another PC in the shop has a switched-on printer, such as a laptop paired for a hand test. Fix: add `.eq("device_id", <its own device id>)`. Until then, switch other PCs' printers off before `pnpm test:flow`.
- `scripts/seed.ts` makes "Fake colour" and "Fake black and white" without what Windows reports (`windows_colour` and `windows_double_sided` stay false). The dashboard therefore unticks their colour and both sides. To keep them as the seed meant, the seed could set those to match.

### How to test P3 by hand

You need the local database, and the website running (`pnpm dev`). Do not run `pnpm fake:agent` at the same time, or it takes the orders.

1. Pair the PC as in P2, step 1 to 4. Start the program with only the test printer:
   PowerShell: `$env:PRINT_AGENT_TEST_PRINTERS="Test Shop Printer"; pnpm --filter @print-shop/print-agent start`
2. On the dashboard, open **PC and printers**. Under your PC, tick **Switched on** for Test Shop Printer and click **Save**.
3. In another terminal: `pnpm fake:order --online --count 10 --pages 1`
4. Watch the program. It should show "Printing order #… on Test Shop Printer…" for each order in turn, then "Last: order #… printed." for the last one.
5. Open the **Dashboard**. Within 10 seconds all ten should say **Printed, waiting for pickup**, with the lowest order number first.
6. **One at a time.** In Windows, open Settings → Bluetooth & devices → Printers & scanners → Test Shop Printer → Open print queue, and pause the printer. Make two more orders: `pnpm fake:order --online --count 2 --pages 1`. Within about a minute, the program says Test Shop Printer is paused and starts nothing new. Resume the printer: within a minute both print, one after the other. In the Windows queue, each job is named like `order-1052-…`, never a customer's file name.
7. **No reprint after a crash.** Pause the printer again and make one order. The program may send it to Windows before it notices the pause. If the dashboard shows **Printing**, close the program while the job waits in the Windows queue. Open it again: the dashboard should say **Unsure: check the paper**, and the program should not send it again. Resume the Windows queue afterwards.
8. **Nothing prints on other printers.** Start the program with `$env:PRINT_AGENT_TEST_PRINTERS="Microsoft Print to PDF"`. Even if you switch Print to PDF on in the dashboard, no "save as PDF" window should ever open.

## P2: pair the PC, list its printers, sign of life

**Done when:** unplugging the internet shows the shop as offline within 3 minutes.

### What works, with tests

- **Pairing.** The owner opens **PC and printers** on the dashboard and makes a one-time code, such as `7KQ4-M9TX`. The code works once and for 10 minutes. Only its hash is saved, in the existing `devices.pairing_code_hash` column. The PC sends the code to `/api/devices/pair` and gets its own login. That login sees only its own shop. Staff cannot make codes or remove PCs. (`apps/web/e2e/pairing.spec.ts`)
- **The PC never gets the secret key.** It gets only the public key, and refuses to keep anything that looks like a secret key. A test checks that the print program's code never mentions the secret key. (`apps/print-agent/src/rules.test.ts`, `pairing.test.ts`)
- **The saved login** is encrypted by Windows (Electron `safeStorage`). It is never saved as plain text. If Windows cannot protect it, it is not saved at all.
- **Removing a PC.** The owner clicks **Remove PC**. The database stops trusting it at once, and its login is deleted. The program then forgets the login and asks for a new code.
- **Printers.** The program lists every printer Windows has. It reads colour, both sides and A4 from each printer's own capability list. (The simpler Windows field claimed colour for "Test Shop Printer", which has none.) If Windows cannot say, the answer is no. Each printer that cannot be used says why: it does not print on paper, it is a fax, it has no A4, or it is offline, paused, out of paper, jammed, open, out of toner or showing an error. (`printer-check.test.ts`, using this laptop's real list)
- **New printers start switched off.** The owner chooses what each printer is used for. Colour and both sides can be chosen only if Windows says the printer has them. A printer that can never print cannot be switched on, and the database refuses it too.
- **Suggestion.** If only one printer can print, the PC window and the dashboard suggest it for everything it supports. The owner clicks **Use this suggestion**. (`packages/shared/src/printers.test.ts`)
- **Sign of life** every minute. Without internet, the program shows "No internet" and tries again every 15 seconds. (`sign-of-life.test.ts`)
- **Offline within 3 minutes.** The dashboard turns a PC from Online to Offline exactly 3 minutes after its last sign of life, using the server's clock, without reloading. (`apps/web/e2e/pc-page.spec.ts`)
- **The real window** was tested end to end on this laptop: pair, Online, printer list, Test only label, suggestion, removal. (`apps/web/e2e/print-agent.spec.ts`, Windows only)
- **The window is locked down,** following Electron's security checklist. It has no Node.js and runs sandboxed. It loads only our three files through `app://`, under a strict Content-Security-Policy. It cannot navigate, open windows or get any permission. It can only ask for the status and send a code, and the main process checks each request.
- **Nothing is printed.** The program has no print code yet, and a test checks for it.

### Not tested yet

- **Pulling out a real internet cable.** Locally, the database is on the same laptop, so a cable cannot be tested until the website and database are hosted (J1). The tests stop the signs of life by closing the program, or by moving the last sign of life 3 minutes back, and check that the program says "No internet" when the database cannot be reached.
- **A real printer.** This laptop has only pretend printers, so "Ready" was seen only through the test switch.
- **The customer page** asks for the shop's status once a minute (Ashil's code). So after 3 minutes it can take up to one more minute to say offline there. The dashboard is exact.
- **The installed program** (step J3). It has no website address yet, so it refuses to start.

### Decisions

- **Electron 45** (current) runs the TypeScript files directly, so there is no build step. `erasableSyntaxOnly` makes the type check refuse TypeScript that Node cannot run.
- **New migration for Ashil:** `supabase/migrations/20261224140000_printer_reports.sql`. It adds to `printers` what Windows reports (`windows_colour`, `windows_double_sided`, `problem`, `test_only`, `checked_at`), a rule that a printer that can never print cannot be switched on, and `report_printers()`. That function lets a PC update only its own printers and adds new ones switched off. Pairing needed no database change.
- **New in packages/shared:** `printers.ts`, with the printer problems, their messages and the one-printer suggestion. A test checks that the migration accepts the same problem codes.
- The `enabled` default stays `true`, because Ashil's test data adds printers without saying `enabled`. `report_printers()` switches new printers off itself.
- Owner only, in the website: making a code, removing a PC and choosing what a printer is used for. Staff can see the page.
- `sendSave` (P1) now also returns the server's answer, so the page can show the new code.

### The test switch

Off unless `PRINT_AGENT_TEST_PRINTERS` is set. It is refused in the installed program, and refused unless the website is on this computer. You choose what each pretend printer can do:

```
PRINT_AGENT_TEST_PRINTERS="Test Shop Printer=colour,both-sides"
```

Features are `bw`, `colour` and `both-sides`. Black and white is always on. Separate several printers with `;`. These printers show **Test only** on the PC and the dashboard.

To print on a **real** printer from a developer's copy, use the real-printer switch instead: see "Printing on a real printer from a developer's copy" near the top.

### Must do before a real shop uses it

- [ ] **Limit repeated tries on `/api/devices/pair`.** Anyone can reach it. The code is hard to guess (8 letters, about 850 billion choices), works once and lasts 10 minutes, but there is no limit on tries yet.
- [ ] Put the real website address in `INSTALLED_SITE_URL` (`apps/print-agent/src/config.ts`) when building the installer (J3).
- [ ] At J3, also switch off Electron's risky options in the installed program ("fuses": run as Node, `NODE_OPTIONS`, `--inspect`). That needs the `@electron/fuses` package, so ask first.
- [ ] Later, with Ashil: stop PCs adding printers directly (the old insert rule from S3). They use `report_printers()` now. This needs a change to his access test.

### How to test it by hand

You need the local database (`pnpm db:start`, `pnpm seed`, `pnpm env:local`).

1. Start the website: `pnpm dev`. Open http://localhost:3000/shop/login and sign in as `owner@sample.test` (password `sample-shop-only`).
2. Click **PC and printers**. Type a name, such as "My laptop", and click **Make a pairing code**.
3. In a second terminal, start the print program with the test switch:
   PowerShell: `$env:PRINT_AGENT_TEST_PRINTERS="Test Shop Printer=colour"; pnpm --filter @print-shop/print-agent start`
4. Type the code into the program and click **Pair this PC**. Within a few seconds it should say **Online**, list every printer, and show why Print to PDF, OneNote and Fax cannot be used. Test Shop Printer should be marked **Test only**, with a suggestion to use it.
5. Reload the dashboard. "My laptop" should say **Online** and show the same printers. Click **Use this suggestion**, and Test Shop Printer becomes switched on.
6. **The main test.** On your laptop the database runs locally too, so turning off Wi-Fi does not cut the program off. Instead, close the print program: from the dashboard's side, that looks exactly like a PC that lost its internet. Note the "Last sign of life" time. The dashboard should switch to **Offline** 3 minutes after it, without you reloading.
7. Open the program again. Within a few seconds it should say **Online**, and the dashboard within 30 seconds.
   The real cable test needs the hosted website and database, so it belongs to step J1. Then pull the cable: the program says "No internet" within a minute, and the dashboard on your phone says **Offline** within 3 minutes.
8. Close the program and open it again. It should not ask for a code: the login was kept.
9. On the dashboard, click **Remove PC**. Open the program again. It should say the owner removed this PC and ask for a new code.
10. Sign in as `staff@sample.test`. You should see the PC and printers, but no buttons to pair, remove or change them.
