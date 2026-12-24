# Shop side: progress

Akanksha's steps P1 to P6 from [BUILD_GUIDE.md](BUILD_GUIDE.md). Each step has its own branch and pull request.

| Step | Branch | State |
| --- | --- | --- |
| P1 Login, roles, settings, rates, QR poster | `shop/p1-login` | Pull request open, not merged |
| P2 Pair the PC, list its printers, sign of life | `shop/p2-pair-pc` (from `shop/p1-login`) | Done, pull request open |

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
