# Akanksha: start here

You build the shop side: everything from `queued` to `collected`. Ashil builds the customer side. The full plan is in [BUILD_GUIDE.md](BUILD_GUIDE.md).

## 1. Print test (step S1): start now

You do not need to wait for Ashil's setup pull request.

You need a Windows laptop, the shop's printer, Node.js 24, pnpm, Git and Claude Code. Make a new empty folder **outside** this repo, open Claude Code there and paste:

```
I am testing whether a Node.js program can print PDFs on a real shop printer on Windows.
Make a small command that prints one PDF through the pdf-to-printer package. Check its current official docs first.

It must be able to:
1. List the printers on this PC.
2. Print a chosen PDF on a chosen printer, in black and white or colour, on one side or both sides, on A4.

Also make a 3-page A4 test PDF with a large page number, some coloured shapes, and a thin border 10 mm from each edge.
Show me the exact command and wait for my OK before every real print. Never print by yourself.
Make small commits in this folder. Never add Claude as an author or co-author.
At the end, write RESULTS.md with the printer model, Windows version, and what worked and what did not.
```

It is done when the shop's printer correctly prints:

- [ ] Black and white, one side
- [ ] Black and white, both sides
- [ ] Colour, if the printer has it
- [ ] All pages, in order, with nothing cut off at the edges

## 2. Review and merge the setup

1. Accept Ashil's GitHub invitation to the repo.
2. Open the pull request from `setup/foundation`. Check that both GitHub checks are green.
3. Read `supabase/migrations`. You both own the database, and a merged migration is never edited, only added to.
4. Merge it.

## 3. Set up your laptop

Install Docker Desktop and open it. Then run:

```
git clone https://github.com/Ashil07/xero
cd xero
git config user.name "Your Name"
git config user.email "your GitHub email"
git config core.hooksPath .githooks
pnpm install
pnpm db:start
pnpm seed
```

The first `pnpm db:start` downloads about 3 GB. You get your own local database and need no keys.

Check that it works. Both commands should pass:

```
pnpm test:db
pnpm test:flow
```

## 4. Add your print test

On a branch called `shop/s1-print-test`, put your print test code and `RESULTS.md` in `apps/print-agent`. Do not copy `node_modules`. Open a pull request for Ashil to review.

## 5. Build the shop side

Open Claude Code in the repo and paste:

```
The guide is already saved at docs/BUILD_GUIDE.md. Do not save it again or change it.
Setup is already done. Follow only "Prompt 3: shop side".
Do not run any other prompt.
```

It starts with step P1. After each step, open a pull request, then start a fresh session and paste the same prompt again.

You never need to wait for the customer side:

| Command | What it does |
| --- | --- |
| `pnpm fake:order --count 10` | Adds cash orders that wait for approval |
| `pnpm fake:order --online` | Adds a paid order, ready to print |
| `pnpm fake:agent` | Acts like the shop's PC, until your real print program is ready |

## Ask Ashil before you change

- Customer pages, or files, pricing and payment code
- `packages/shared`
- `supabase/migrations`. Agree on it together, then add a new migration.
