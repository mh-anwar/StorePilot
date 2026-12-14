# StorePilot

A Shopify app for answering chargebacks on Shopify Payments.

When a dispute comes in, StorePilot collects the order details Shopify already has
(payment checks, tracking, refunds, the customer's past orders, your policies),
suggests whether to fight it, and drafts a response. You edit the draft and submit
it from the Shopify admin. Nothing is sent until you submit.

![Dispute inbox](docs/screenshots/inbox.png)

Most small stores lose chargebacks because they never respond. The evidence is spread
over several admin pages and the deadline is short. Services that handle it for you
usually take 20-25% of what they recover. StorePilot is a flat monthly price instead.

## How it works

- Disputes are synced on install and kept current with the `disputes/create` and
  `disputes/update` webhooks. The inbox is sorted by deadline, filters by Needs
  response, Submitted, Won, Lost or All, and searches by order number, customer
  name or email. Filters live in the URL, so a view can be bookmarked.
- Each dispute shows how long is left ("Due today, 5 h left"), with banners for
  disputes due within 24 hours or past their deadline. Disputes that are submitted,
  closed or past the deadline can't be changed.
- For each dispute it builds an evidence pack from the GraphQL Admin API: the order,
  AVS/CVV/IP results, fulfillments and tracking with the carrier's scan events,
  refunds, the customer's earlier orders and account age, the order's timeline,
  Shopify's risk assessment, and store policies. If one of the optional lookups
  fails, the pack says what it couldn't read instead of failing.
- Each reason code has its own checklist. A "not received" dispute needs proof of
  delivery, a "fraudulent" one leans on AVS/CVV and history, "credit not processed"
  on the refund record, a digital order on proof of access. The score gives a
  recommendation: fight, accept, or review. Small disputes with weak evidence get
  "accept".
- The dispute page shows how complete the evidence is, with a "How to fix" hint for
  each weak or missing item (fix it in Shopify and refresh the pack, or say it in the
  response). Refreshing doesn't use up a pack.
- You can add your own notes for the bank (emails with the customer, phone calls).
  They're rescored at no cost and go into the letter under "Our records of contact
  with the customer".
- The draft is a letter (a short summary, numbered facts taken from the pack, and a
  request) plus the evidence fields the bank asks for. On paid plans Claude writes it;
  on Free a template fills in the same fields, except for one free Claude draft per
  store. Claims the pack can't back up are listed under "Before you submit" for you
  to check.
- You can edit everything, copy the letter, and save it back to Shopify. Submitting
  can only happen once, so the app asks you to confirm first.
- Each dispute has a timeline of Shopify's dates (opened, deadline, evidence sent,
  closed) and what happened in StorePilot.
- Outcomes come back by webhook. The dashboard shows win rate, money recovered,
  money lost to disputes nobody answered, and results by month and by reason. The
  inbox exports to CSV for bookkeeping (no customer details in the file).
- Every plan gets an email when a dispute arrives and again when 1 day is left;
  Growth and Pro also remind 7 and 3 days before the deadline. New installs get one
  welcome email after the first import (open disputes, nearest deadline, money lost
  to unanswered disputes, setup steps left), and every plan gets a short monthly
  summary. When a bank decides a dispute, every plan gets an outcome email: the
  amount won back and the year's total, or what the evidence lacked and one thing
  to do next time. Each email ends with a link to the settings that turn it off.
- New installs get a short setup checklist on the home page (import, support email,
  policies, plan).

![Dispute detail](docs/screenshots/dispute.png)

| | |
|---|---|
| ![Recommending accept on a small fraud claim](docs/screenshots/accept-recommendation.png) | ![Submit confirmation](docs/screenshots/submit-confirm.png) |

## Demo

There's a demo at `/demo` with a seeded store and ten disputes. It runs the same code
against an in-memory version of the Admin API, so you can draft, edit, submit, trigger
a new dispute and have the bank decide it. Each visitor gets their own copy of the store
(an `sp_demo` cookie holds a random id), so nobody sees another visitor's changes. Stores
idle for a day are deleted; at most 500 are kept, and the least recently used one makes
room past that. The demo never sends email and caps simulated disputes at 25.

```bash
pnpm install
pnpm prisma migrate deploy
pnpm dev:demo          # http://localhost:5173/demo
```

## Free public pages

These need no install and are listed in `/sitemap.xml`:

- `/guides`: 16 guides, one for each dispute reason plus inquiries, deadlines and
  preventing chargebacks. Each says which Shopify evidence field each item goes in.
- `/tools/response-letter`: pick a reason, fill in your order details, and get an
  editable response letter and evidence checklist. The letter is built in the
  browser; what you type isn't sent anywhere.
- `/calculator`: what a percentage-fee service would cost you in a year, next to
  the plan that fits.

## Installing

See [docs/INSTALL.md](docs/INSTALL.md). Short version: create the app in Shopify's
Dev Dashboard, deploy to Render with the button in that doc, release a version pointing
at your server, then install it on your store. You don't need the Shopify CLI.

## Plans

| Plan | Price | |
|---|---|---|
| Free | $0 | 3 evidence packs a month, template drafts plus one free draft written by Claude, email when a dispute arrives and 1 day before its deadline |
| Growth | $29/mo | 30 packs a month, Claude drafts your responses, with the template if Claude is unavailable (one win over $29 a month covers it), email when a dispute arrives and 7, 3 and 1 day before its deadline |
| Pro | $79/mo | Unlimited, Claude drafts with a stronger model (template if Claude is unavailable), drafts written as soon as a dispute arrives, email when a dispute arrives and 7, 3 and 1 day before its deadline |

Billed through Shopify with a 7-day trial.

## Stack

Built on Shopify's React Router app template: embedded with App Bridge, Polaris web
components, token-exchange auth, Prisma with SQLite.

- All Admin API queries and mutations are in
  [`app/lib/shopify/queries.ts`](app/lib/shopify/queries.ts). Evidence is saved with
  `disputeEvidenceUpdate`.
- Scopes: `read_orders`, `read_customers`, `read_legal_policies`,
  `read_shopify_payments_disputes`, `read_shopify_payments_dispute_evidences`,
  `write_shopify_payments_dispute_evidences`.
- Webhooks: disputes, app uninstall, subscription updates, and Shopify's three
  privacy webhooks. `customers/redact` scrubs that customer from packs and drafts;
  `shop/redact` deletes the shop's data.
- Scoring ([`evidence.ts`](app/lib/disputes/evidence.ts)) is ordinary code, so the
  reason for a recommendation is always visible. The model only writes the text.
- Drafting ([`ai.server.ts`](app/lib/disputes/draft/ai.server.ts)) uses Haiku on Growth
  and Sonnet on Pro with a prompt for each reason. The evidence pack is passed as
  escaped data, not instructions. Output is validated with Zod and checked for
  amounts that aren't in the pack and for placeholders; if a check fails, the
  template draft is used instead. Names, emails and addresses come from Shopify,
  not the model. Shopify's risk rating and staff comments are used for scoring only
  and never reach the model or the bank.
- The hourly email run takes a lease in the database (`JobLock`), so only one run
  sends at a time, and every email carries a Resend idempotency key.
- Deploys with Docker, Render or Fly. One instance, SQLite on a mounted disk.

```
app/
  lib/shopify/          Admin API queries and response normalizers
  lib/disputes/         sync, evidence packs, scoring, deadlines, inbox filters,
                        CSV export, results by month/reason, timeline, fix hints
  lib/disputes/draft/   template and Claude drafts
  lib/disputes/packet/  evidence packet PDF
  lib/jobs/             job queue: webhook follow-up work, hourly reconcile
  lib/alerts/           deadline alerts, monthly summary, the hourly email run
  lib/demo/             demo store and mock Admin API
  lib/guides.ts         public guides
  lib/letter-tool.ts    the free response letter generator
  lib/should-i-fight.ts the free "Should I fight it?" checker
  lib/job-lock.server.ts  database lease for background jobs
  lib/gdpr.server.ts    privacy webhooks
  components/           inbox, dispute detail, settings, plans
  routes/               app.*, webhooks.*, demo.*, guides.*, tools.*, cron.*,
                        reason-codes.*, compare.*, ops.funnel, calculator,
                        privacy, sitemap, healthz
scripts/                demo walkthrough and listing screenshots
test/
  unit/  integration/  e2e/
```

## Tests

```bash
pnpm typecheck
pnpm test               # unit
pnpm test:integration   # SQLite + mock Admin API
pnpm test:e2e           # real Shopify library against a fake Shopify
pnpm walkthrough        # headless Chrome through the demo (server must be running)
pnpm screenshots:listing  # App Store screenshots from the demo, 1600x900 (server must be running)
```

Integration tests use SQLite; run `pnpm prisma migrate deploy` first. The walkthrough
and listing screenshots expect `BASE_URL` (for example `http://127.0.0.1:3457`) and a
production build (`pnpm build && pnpm start`). See
[docs/APP_STORE_LISTING.md](docs/APP_STORE_LISTING.md) for the screenshot options.

## License

MIT
