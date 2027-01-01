# Installing StorePilot on your store

Start on a development store. The dashboard path below tests installation without a CLI.
Public distribution also needs the access approvals, webhook configuration and review checks below.

**You need**

- A Shopify Dev Dashboard account (free, at [dev.shopify.com](https://dev.shopify.com/dashboard/)).
- A store that takes payments through Shopify Payments, or a development store
  (disputes only exist on Shopify Payments).
- A [Render](https://render.com) account. The Starter instance plus a 1 GB disk is about $7.25/month.
- Optional: an [Anthropic API key](https://console.anthropic.com/) for Claude-written
  rebuttals. Without one, StorePilot writes drafts from its built-in templates.

---

## 1. Create the app and copy its keys

1. Open the [Dev Dashboard](https://dev.shopify.com/dashboard/) → **Apps** → **Create app**.
2. Choose **Start from Dev Dashboard**, name it `StorePilot`, and select **Create**.
3. Open the app's **Settings** and keep the tab open. You need the **Client ID** and
   **Client secret** in the next step.

## 2. Deploy the server

Click **[Deploy to Render](https://render.com/deploy?repo=https://github.com/mh-anwar/StorePilot)**.
Render reads `render.yaml` and has five manual settings:

| Render asks for | Paste |
|---|---|
| `SHOPIFY_API_KEY` | the **Client ID** |
| `SHOPIFY_API_SECRET` | the **Client secret** |
| `ANTHROPIC_API_KEY` | Optional for testing. Leave empty for template drafts |
| `RESEND_API_KEY` | Optional for testing. Leave empty to prevent email |
| `ALERTS_FROM_EMAIL` | With Resend, a sender on a verified domain. Otherwise leave empty |

If Render requires all five fields, remove unused optional keys from your own
blueprint before applying. Configure and verify email and AI before advertising
these features to merchants.

Click **Apply**. The first build takes 3-5 minutes. When it's live, Render shows the
service URL, something like `https://storepilot-ab12.onrender.com`. Open
`<that URL>/healthz`: expect HTTP 200 and `"ok":true` alongside queue and alert counts. You don't have to tell the app its
own URL; it reads it from Render (`RENDER_EXTERNAL_URL`).

You can also open `<that URL>/demo` now to try the whole product on a fake store.

## 3. Point the app at your server

Back in the Dev Dashboard, open the app → **Versions** → **Create version** and fill in:

| Field | Value |
|---|---|
| App URL | `https://<your-render-url>` |
| Embed app in Shopify admin | On |
| Webhooks API version | `2026-10` |
| Scopes | `read_orders,read_customers,read_legal_policies,read_shopify_payments_disputes,read_shopify_payments_dispute_evidences,write_shopify_payments_dispute_evidences` |
| Redirect URLs (if shown) | `https://<your-render-url>/auth/callback` |
| Compliance webhooks (if shown) | `https://<your-render-url>/webhooks/compliance` for all three |

For a public app, configure and enforce the [Admin API IP allowlist](https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements#configure-and-enforce-an-ip-allowlist)
with the service's outbound addresses in the Dev Dashboard. Check that your host
provides stable outbound addresses for every instance before enabling enforcement.

Select **Release**.

## 4. Install

On the app's overview page, select **Install app** in the **Installs** card, pick your
store, and select **Install**. Shopify opens StorePilot inside your admin.

On that first load StorePilot:

1. exchanges the session token for an offline access token (stored in SQLite on the Render disk),
2. registers its webhooks: `disputes/create`, `disputes/update`, `app/uninstalled`,
   `app_subscriptions/update`,
3. reads your store name and published refund/shipping policies,
4. imports every Shopify Payments dispute on the store.

Check Settings and compare the inbox with Shopify. The initial import can fail
without blocking installation. Check the install logs and use **Sync from Shopify**
if needed. Confirm webhook registrations separately. A working health check only
proves the server and database respond.

---

## Things Shopify asks of apps that read customer data

**Protected customer data.** Evidence packs include the customer's name, email and
shipping address, which Shopify treats as protected customer data. Configure the required fields for development stores too. Before installing on a live store, go to the app's
**API access** page in the Dev Dashboard, request access to protected customer data
(name, email, address) and give the reason "Building dispute evidence for the
merchant's own chargebacks". StorePilot only stores this inside the dispute's
evidence pack (and in any notes the merchant writes for the bank) and erases both
on `customers/redact` (see the privacy policy at `/privacy` on your server).

**Orders older than 60 days.** Disputes can arrive up to 120 days after a sale, but
`read_orders` only returns the last 60 days of orders. If a pack fails with "Shopify
didn't return order …", request the `read_all_orders` scope on the API access page,
then add it to the version's scopes and to the `SCOPES` environment variable on Render.

**Returns.** StorePilot can mention returns opened on the order, but only with the
`read_returns` scope, which it doesn't request yet. Without it, packs simply leave
returns out; nothing else is affected.

**Compliance webhooks.** If the version form doesn't show compliance webhook fields,
StorePilot still works on your own store. They're required to list on the App Store;
the Shopify CLI route below sets them from `shopify.app.toml`.

## Billing

Plans are charged through the Shopify Billing API (Free, Growth $29, Pro $79, 7-day
trial). `BILLING_TEST_MODE` is `true` by default, so approving a plan creates a test
charge and nobody is billed. Set it to `false` only when the app is publicly
distributed; Shopify doesn't allow Billing API charges from custom-distribution apps.

## Environment variables

| Variable | Required | What it does |
|---|---|---|
| `SHOPIFY_API_KEY` | yes | Client ID |
| `SHOPIFY_API_SECRET` | yes | Client secret; also verifies webhook signatures |
| `SHOPIFY_APP_URL` | no on Render/Fly | Public URL. Detected from `RENDER_EXTERNAL_URL` or `FLY_APP_NAME` |
| `DATABASE_URL` | yes | `file:/data/storepilot.sqlite` (the persistent disk) |
| `SCOPES` | no | Defaults to the six scopes above |
| `ANTHROPIC_API_KEY` | no | Turns on Claude drafts for Growth (Haiku) and Pro (Sonnet) |
| `STOREPILOT_MODEL` | no | Force one Claude model for every draft |
| `BILLING_TEST_MODE` | no | `true` (default) creates test charges |
| `REGISTER_WEBHOOKS` | no | `off` skips API webhook registration (if you deploy `shopify.app.toml` instead) |
| `DEMO_MODE` | no | `off` disables `/demo`; the public pages then hide their demo links and the sitemap leaves it out |
| `DEMO_AI` | no | `on` lets the public demo use your Anthropic key (off by default) |
| `SHOPIFY_APP_STORE_URL` | no | The app's App Store listing (https). Once set, every public Install button goes there (the domain form stays as "Already installed? Log in") and won-dispute emails ask for a review |
| `PRIVACY_CONTACT_EMAIL` | before listing | The data-request address shown on `/privacy`. Without it (or with the `example.com` placeholder) the page points to the App Store listing's support contact instead |
| `RESEND_API_KEY` | no | Sends deadline alerts, outcome emails (won/lost), welcome emails and monthly summaries through [Resend](https://resend.com). Without it no email is sent |
| `ALERTS_FROM_EMAIL` | with Resend | Sender address on a domain verified in Resend, e.g. `StorePilot <alerts@yourdomain.com>` |
| `DEADLINE_ALERTS` | no | `off` stops the built-in hourly alert run |
| `CRON_SECRET` | no | Enables `GET/POST /cron/deadlines` (with `Authorization: Bearer <secret>`) to trigger an alert run from an outside scheduler. If a run is already going it answers `200 {"skipped":"locked"}` and sends nothing |
| `JOBS` | no | `off` stops the built-in background worker (jobs wait in the database until it is back on); `inline` runs each webhook's job before answering, for debugging (the worker then only picks up retries and the hourly tasks) |

### Deadline alerts

Every plan gets an email when a dispute arrives and again on its last day;
Growth and Pro also get reminders with 7 and 3 days left. One digest per shop per run. The server runs this every hour
by itself; each dispute is emailed at most once per stage, so extra runs through
`/cron/deadlines` are harmless. Accepted, submitted and expired disputes are left
out. Merchants can turn alerts off or change the address in Settings. Emails go to
the store's email unless they set another one.

The same hourly run sends a **monthly summary** (every plan) early each month:
disputes opened, responses sent, won and lost, money recovered, and anything
still open. Quiet months are skipped and each store gets at most one per month.
Merchants can turn it off in Settings. Months are calendar months in UTC, so the
summary for November goes out in the first hour after 00:00 UTC on December 1.

Only one email run happens at a time. Each run takes a lease in the database
(the `JobLock` table, 15 minutes, extended while the run works), so the hourly
timer, `/cron/deadlines` and a second instance during a deploy never send the
same email twice. A crashed run's lease expires on its own. Every email also
carries a Resend idempotency key, so if the server dies after Resend accepted an
email but before it was recorded, the retry an hour later is dropped by Resend
instead of reaching the merchant twice. Resend rate limits and server errors are
retried a couple of times; a rejected address stops that month's summary, or
that deadline alert, from being retried and is noted in the store's activity
log. The "Send test email"
button in Settings never sends from the public demo.

### Background jobs

Dispute webhooks answer Shopify right away: they save the dispute and queue the
rest (reading it again from Shopify, building the evidence pack, the Pro
auto-draft) in the `Job` table. A worker inside the server runs queued jobs
within a few seconds, retries failures with backoff (30 s, 1 min, 2 min, 4 min,
then gives up), and picks a job up again if the server died mid-run. Once an hour
it also re-reads every open or under-review dispute, so a won or lost decision
still shows up if its webhook never arrived. `/healthz` shows how many jobs are
waiting and how late the oldest one is, and `alerts.overdue`: deadline emails owed
for over two hours (the email provider refusing us, a revoked key, a stopped
scheduler). Point an uptime monitor at `/healthz?strict=1`, which answers 503 while
any are overdue; the platform health check stays on plain `/healthz`.

## Updating

Redeploy from the latest commit (on Render, **Manual Deploy** → **Deploy latest
commit**, or turn on auto-deploy). Database migrations run on every start
(`prisma migrate deploy` in the Docker command), so there's nothing to run by hand.
Migrations only add tables and columns; recent ones add `Dispute.evidenceNotes`
(merchant notes for the bank) and the `JobLock` table (the email run's lease).

Existing evidence packs keep what they had when they were built. Press **Refresh
evidence** on a dispute to rebuild its pack with the newer data (delivery scans,
earlier orders, the order timeline); refreshing doesn't use up a pack.

While Render starts the new version, the old one is still running for a moment.
Both may try the hourly email run; the lease means only one of them sends.

## Other ways to run it

**Fly.io.** `fly launch --copy-config --no-deploy`, then
`fly volumes create storepilot_data --size 1`,
`fly secrets set SHOPIFY_API_KEY=… SHOPIFY_API_SECRET=…` and `fly deploy`.
The app URL is `https://<app-name>.fly.dev`. Keep exactly one machine: SQLite lives on its volume.
(The email lease covers a deploy's brief overlap, not two machines with separate databases.)

**Any Docker host.** `docker build -t storepilot .` and run it with the variables above,
a volume at `/data`, port 3000, and HTTPS in front of it.

**Shopify CLI (for App Store submission or local development).**

Install [Shopify CLI](https://shopify.dev/docs/api/shopify-cli) separately.
Use Node 22.12 or newer and the pnpm version in package.json. For local
development, use a separate development app and copy .env.example to .env,
setting the development credentials and a local SQLite URL.

```bash
pnpm install --frozen-lockfile
pnpm run setup
```

In a private configuration copy, set `client_id` to the selected app's Client ID
and replace both example.com URLs with the service URL and its /auth/callback.
Keep the scopes and all webhook subscriptions in shopify.app.toml.
[App config link](https://shopify.dev/docs/api/shopify-cli/app/app-config-link)
can replace the file with dashboard settings. If you use it, compare against
the original before continuing. Never put a client secret in TOML.

Use `pnpm dev` only with the development app. For a release, verify the
production app identity, URLs, scopes and compliance topics before running
`pnpm shopify app deploy` with that configuration. This releases Shopify
configuration separately from the web server. Once app-specific subscriptions
are deployed, set `REGISTER_WEBHOOKS=off` on that server to avoid duplicate
registrations. Check all three [privacy topics](https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance)
before onboarding. For a customer data request, download the export in Settings
and deliver it securely to the merchant within 30 days. Exports expire.

## Troubleshooting

- **Blank page or "Detected an empty appUrl" in the logs.** `SHOPIFY_API_KEY`,
  `SHOPIFY_API_SECRET` or the app URL isn't set. `/healthz` and `/demo` still work.
- **"Invalid session token" loop in the admin.** The Client ID on the server doesn't
  match the app you installed, or the version's App URL points at a different server.
- **No disputes show up.** Disputes only exist for Shopify Payments. Use
  **Sync from Shopify** on the inbox to re-import, and check the Render logs for
  `[install]` lines.
- **Webhooks return 401.** The server's `SHOPIFY_API_SECRET` isn't this app's secret.

## Backups

All of StorePilot's data is one SQLite file (`DATABASE_URL`, `/data/storepilot.sqlite` on the
volume). The app runs it in WAL mode, so next to it you'll see `storepilot.sqlite-wal` and
`storepilot.sqlite-shm`. Don't copy the `.sqlite` file on its own while the app runs: recent
writes may still be in the `-wal` file. Use SQLite's online backup instead, which is safe while
the app is running:

```bash
# On the server (Fly: `fly ssh console`; Render: the Shell tab).
# The image is Alpine without the sqlite3 tool: `apk add sqlite` first (lasts until the next restart).
sqlite3 /data/storepilot.sqlite ".backup '/data/backup-$(date +%F).sqlite'"
sqlite3 /data/backup-$(date +%F).sqlite "PRAGMA integrity_check;"   # prints "ok"
```

Then copy the backup off the volume (`fly ssh sftp get /data/backup-….sqlite`) and delete it
there. Run it daily from cron or a scheduled machine, and keep a week or two. To restore, stop
the app, put the backup at the `DATABASE_URL` path (remove any old `-wal` and `-shm` files next
to it), and start the app.

For continuous backups to S3-compatible storage, run [Litestream](https://litestream.io) next to
the app (`litestream replicate /data/storepilot.sqlite s3://bucket/storepilot`). It needs WAL
mode, which StorePilot already uses. Either way, test a restore once before you rely on it.
