# Print Shop

Customers scan a Xerox shop's QR code, upload a file, pay, and the shop's PC prints it.

- [docs/BUILD_GUIDE.md](docs/BUILD_GUIDE.md): the full plan and the prompts to use
- [docs/START_AKANKSHA.md](docs/START_AKANKSHA.md): what Akanksha does first, step by step
- [CLAUDE.md](CLAUDE.md): rules that Claude Code follows in this repo

## Set up your laptop

You need Node.js 24, pnpm, Git and Docker Desktop.

```
git clone https://github.com/Ashil07/xero
cd xero
pnpm install
git config core.hooksPath .githooks
```

Check that `git config user.name` and `git config user.email` are yours.

Open Docker Desktop, then start the local database and add the sample shop. The first start downloads about 3 GB.

```
pnpm db:start
pnpm seed
pnpm env:local
```

Each person has their own local database, so you cannot break each other's data. `pnpm env:local` saves its keys in `apps/web/.env.local` for the website. Run it again after an update: it only adds what is missing.

## Everyday commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Opens the website at http://localhost:3000 |
| `pnpm lint`, `pnpm typecheck`, `pnpm test` | Run these before every commit |
| `pnpm test:db` | Database tests: stages, payments and who can see what |
| `pnpm test:flow` | The full flow, from order to printed, through the local API |
| `pnpm test:web` | The customer pages in a real browser: the internet is cut during an upload, the preview is compared with the PDF, and orders are paid with a fake Razorpay. Uses your Edge or Chrome |
| `pnpm db:reset` | Deletes local data and builds the database again, after someone adds a migration |
| `pnpm db:stop` | Stops the local database |

## Working without the other side

| Command | What it does |
| --- | --- |
| `pnpm fake:order --count 10` | Adds cash orders that wait for approval |
| `pnpm fake:order --online` | Adds a paid order, ready to print |
| `pnpm fake:approve` | Approves all waiting cash orders |
| `pnpm fake:agent` | Acts like the shop's PC and "prints" until you stop it |
| `pnpm fake:agent --once --fail` | Prints what is waiting, but every job fails. `--unsure` acts like a crash |

More options for `fake:order`: `--pages 5`, `--copies 2`, `--colour`, `--mixed`, `--double`, `--no-code`.

The sample shop's page is http://localhost:3000/s/sample-shop. It shows the shop as online while `pnpm fake:agent` runs.

The sample shop's logins are in [scripts/local.ts](scripts/local.ts). They exist only in your local database.

## Paying online on your laptop

1. Run `pnpm env:local`.
2. In the Razorpay dashboard, switch to **test mode** and create API keys. Put them in `apps/web/.env.local` as `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`. Never share or commit them.
3. Run `pnpm razorpay:connect`, then restart `pnpm dev`.

Or skip steps 2 and 3: sign in as the shop's owner, open **Online payments** and enter the test keys there, as a real shop does.

Razorpay cannot send webhooks to a laptop. The order page asks our server to check the payment instead, so it still works. To pay without real money, choose UPI and use `success@razorpay`.

To try a refund, pay for an order and wait until `pnpm fake:agent` has "printed" it. Then run this while `pnpm dev` runs. It refunds your newest printed online order:

```powershell
pnpm try:refund
```

The order page shows when the money was sent. The refund is also in the Razorpay dashboard.

The browser tests use a fake Razorpay and need no keys.

## The 5-minute payment check

The database calls `/api/cron/payments` every 5 minutes. On a hosted project, run this once in the Supabase SQL editor. Until then the check does not run. Use the same secret as `CRON_SECRET` on the server, and never commit it.

```sql
select vault.create_secret('https://your-site.example', 'app_url');
select vault.create_secret('the CRON_SECRET value', 'cron_secret');
```

On a laptop you do not need it: the order page asks for the check itself.

## Good to know

- New tables and functions are closed to everyone by default. A new migration must turn on row-level security and grant access itself.
- `select *` on `orders` is refused for shop logins, because the customer's private link is hidden. Name the columns you need.
- Sheets are numbered from 1 across all copies. Three copies of a 2-sheet file are sheets 1 to 6.
- Studio, for looking at local data, is at http://127.0.0.1:54323.
