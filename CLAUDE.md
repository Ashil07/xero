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
