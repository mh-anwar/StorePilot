# Handoff: push/dec10 (2026-12-10)

Branch `push/dec10` (local only, **not pushed**, nothing deployed, no production migrations run). A one-day
multi-agent push, stopped at ~16:10 by the owner after a usage limit. This section is the **testing plan** for the
next session; older sections further down still apply.

## Status at stop
- Push range `8c414f1..push/dec10`: ~266 commits, 46 merges. Everything finished and coherent is merged; half-done work
  stays on its own branch (list below).
- Final gate on giedi-prime passed: typecheck, migrations-vs-schema, unit 735/735, integration 318/318; eslint clean on
  every app/test file changed in this push after the last fix commit (details below).
- Not verified anywhere: a real dev store (Shopify Admin API, billing, webhooks, the embedded admin iframe), a real
  Anthropic key, a real Resend send, any browser click-through of the embedded app, e2e. Demo/practice flows are
  covered by integration tests against the in-memory Admin API only.

## Final verification (16:25, giedi-prime, HEAD before the lint commit a9e6d07)
- `sp-gate`: typecheck ok · migrations-vs-schema ok · unit **735/735** · integration **318/318**.
- eslint on every app/test .ts/.tsx file changed in this push: 14 errors fixed in the last commit (BOM literals →
  `\uFEFF`, unescaped apostrophes in JSX, unused imports, two regex rules in tests; `.eslintrc.cjs` now ignores
  `_`-prefixed vars and rest siblings). Re-checked: eslint clean, typecheck ok, touched unit 119/119 + merchant-ux 3/3.
  Still open: 2 `import/no-duplicates` warnings in `app/lib/disputes/records.server.ts` (two `@prisma/client` imports).
- Not run: e2e, `pnpm build`, a full eslint over the whole repo.

## What to test first (in this order)
1. `pnpm install --frozen-lockfile` (cleanup round 3 removed prettier/@shopify/api-codegen-preset and declared
   graphql + @shopify/app-bridge-types), then `pnpm typecheck`, `pnpm graphql:check`, `pnpm test`, integration suite.
2. `pnpm prisma migrate dev` on a copy of a dev DB: new migrations this push are job queue, welcome email, funnel
   events and `20261210180000_wave2_fields` (Shop.aiTrialUsedAt, Shop.timezone, Dispute.outcomeEmailedAt).
3. /demo click-through (no store needed): inbox bulk bar, a dispute page (benchmark box, AI trial note on Free, packet
   PDF download, due time in the shop zone), /demo/insights, the guided tour, guide → "Try the live demo" deep links.
4. Dev store (needs the owner): install, `/app/practice`, a real `disputes/create` webhook → job → pack, deadline and
   outcome emails, billing upgrade/downgrade, privacy export download inside the admin, uninstall/reinstall.
5. Owner proofreading list (bank-facing and legal-ish text): see "Owner decisions and proofreading" below.

## Owner decisions and proofreading
- **Attach packet to Shopify** (W2-5): built behind `ATTACH_PACKET=on` (off). Real use needs Admin API 2027-01 and the
  scope `write_shopify_payments_dispute_file_uploads` (every store re-approves). Decide after 2027-01 is stable and
  test on a dev store first (upload format, files per category).
- **Due-date wording**: Shopify's help center says on the due date Shopify submits the order data it has, and disputes
  it marks "Not enough evidence to challenge" are accepted automatically. Guides were fixed (W2-12); app copy still saying
  an unanswered dispute "closes as lost" remains in `network-codes.ts` (DEADLINE_NOTE, all 36 reason-code pages),
  `_index/route.tsx`, `Inbox.tsx`, `alerts/outcome.server.ts`, `alerts/welcome.server.ts`, `pack.server.ts` — some of it
  drives "lost without a response" counts, so it needs a product decision, not only new copy.
- **36 reason-code pages** (`network-codes.ts`) are written from memory, all `reviewed:false`, and are live in the
  sitemap: review before launch or noindex them.
- Guides batch 2: fee refund on a win (Shopify's pages disagree), processing fee after a chargeback, Shopify Protect
  eligibility, CE 3.0 wording (from the unreviewed Visa 10.4 note).
- Plans copy: "Claude writes every response" (falls back to a template when Claude fails), Growth "Pays for itself with
  one win over $29". Privacy page "Last updated" date and its Anthropic/email/retention sections are stale (sweep S1,
  S14, S23, S24 — not fixed).
- giedi-prime load: an agentweb fleet bench (not assigned there) pushed it over 7; StorePilot's runner now uses 3 slots.
- Cleanup with the owner's OK: ~13 finished StorePilot worktrees under `/home/pippin/.t3/worktrees/storepilot/` and their
  rsync copies `giedi-prime:~/fast-work/storepilot-*` (~7 GB); old `~/sp-wt-*` worktrees from Dec 3.

## Unmerged branches (left on purpose)
Local branches (worktrees under `/home/pippin/.t3/worktrees/storepilot/`); each tip is an auto-commit
"WIP: push stopped by usage limit (auto-commit, unverified)":
- `t3/review-evidence-decisions` (Fable R2: evidence/letters/AI review) — 1 WIP commit, unverified, never reported.
- `t3/lost-dispute-review` (W2-15 "why we lost" box for LOST disputes) — 1 WIP commit, unverified.
- `t3/dispute-evidence-packet-pdf` (old track D worktree) — 1 WIP commit, unknown content; inspect before reuse.
- `t3/ultra-dec3-polish` 71f000e and `t3/ultra-dec3-submit-claim` 8a4ef7d — WIP from Dec 3 (their finished commits were
  cherry-picked at the start of this push).
Branches with no commits beyond push/dec10 (agents died before committing, nothing to recover): R5 wave-2 review
(`t3/review-wave2-features`), R6 perf (`t3/review-admin-performance`), T1/T2 test writers
(`t3/lifecycle-integration-tests`, `t3/money-deadline-edge-tests`), FX-A..E sweep fixes (`t3/friendly-error-boundaries`,
`t3/settings-billing-onboarding`, `t3/merchant-dispute-ux-fixes`, `t3/harden-demo-funnel-ux`, FX-D copy
`t3/align-public-claims`). Fable advisors A5 (wave 3 plan) and A6 (App Store readiness) died before reporting: no
output. Fable R3 (`t3/review-email-timing-bugs`) is fully merged; its later restart died before committing more.
All of these delegate tasks are finished (failed at the usage limit) and were not restarted.
giedi-prime clones (`~/fast-work/sp-*`): all finished slices merged; nothing unmerged or dirty there at stop.
Not started / not finished: W2-8 slice 3 (letters, packet PDF dates, stats months, CSV in shop zone), W2-12 slices 3-4
(lost-chargeback + evidence-examples guides, glossary), W2-14 slices 3-4 (tools/calculator, compare/reason codes/privacy
on the accessible frame), cleanup r3 docs + test-helper slices, W2-10 listing screenshots, CE 3.0 in the AI prompt.

## Open bugs and gaps (found, not fixed)
- **Sweep findings S1-S84** (read-only, unverified): `/home/pippin/.t3/worktrees/storepilot/SWEEP_FINDINGS.md`
  (copy in the repo at `docs/SWEEP_FINDINGS_2026-12-10.md`). Highest: no root/app ErrorBoundary (S3, S73); redraft
  replaces saved edits (S26); unsaved editor edits lost on navigation (S28); privacy export download fails inside the
  admin (S49); "Reload from my store" wipes unsaved settings (S50/S80); every plan switch starts a new trial (S55);
  Inbox loader calls Shopify billing on every 4 s revalidation (S27/S40); Activity.disputeId unindexed (S38);
  cross-store benchmark scans all disputes per page view (S37); outcome email calls accepted disputes "nobody answered"
  (S13). Each needs verifying against current code first (a few, e.g. S2/S61 demo links, are already fixed).
- From R4 (traced, no fix): demo/practice "Prepare all" can skip disputes when the background worker claims the inline
  jobs first (handler returns early for demo shops); demo draft writes are unbounded per visitor (~20 KB a version);
  landing install form ignores `shopifyConfigured` (dead "installs not open" branch, `client_id=not-configured`);
  `/demo/simulate` 500 on a `back` with newlines/non-Latin-1; submit/prepare leases taken before the shop check (low).
- From the wave-2 risk review still open: Job lease (5 min) can expire mid-draft (no heartbeat); `JOBS=inline` strands
  failed jobs; customers/redact keeps `customerHistory.recent`; Job rows survive shop/redact.

## Base: fast-forwarded onto `t3/ultra-dec3`
`push/dec10` started at 8c414f1 (same as `growth/2026-11-26`). The Fable architecture advisor found that the local,
never-pushed `t3/ultra-dec3` (14dc77f) was 113 commits ahead and a straight continuation, so `push/dec10` was
fast-forwarded onto it. Then cherry-picked from the unmerged side branches (the finished commits only):
- 2da708b calculator label shows the clamped fee (from `t3/ultra-dec3-polish`)
- 05d2eca stats never add up different currencies (from `t3/ultra-dec3-polish`)
- b292062 Submit / Save to Shopify claimed in the DB via JobLock (from `t3/ultra-dec3-submit-claim`)
Dropped (WIP, unfinished, untested): 71f000e shop time zone in letters/emails; 8a4ef7d notes-vs-rebuild race.
Both remain on their branches if someone wants to finish them.
- 39ad7ee fix: "Last read N min ago" on the refresh-evidence box lacked `suppressHydrationWarning`
  (hydration-time test failed on the merged branch); the test also accepted no wrapping opt-out (false positive).

Merged-base verification (15:00): typecheck clean; unit 433/433 after the hydration fix; integration 113/116, the 3
failures were the cherry-picked submit-claim tests timing out at 5 s on a busy machine (1-2 s each alone, 5/5 pass
with a longer timeout) → integration `testTimeout` raised to 20 s (vitest.integration.config.ts). e2e not run.

## Plan for this push (from 3 Fable advisors, lead's decision)
Advisors: architecture/product, merchant UX/growth, risk/testing (all `claude-fable-5-2`, effort high).
Wave 1 builders, each in its own worktree, with file ownership so they don't collide:
- A. Durable job queue: webhooks return fast, slow pack/draft work in a `Job` table worker, dedupe on webhook id,
  hourly reconciliation of open disputes (missed outcome webhooks), queue depth in /healthz.
- B. Lifecycle emails: Free plan gets the arrival + last-day emails (no silent expiry), welcome email after install.
- C. Activation: "Answer this one first" card + one-click Prepare (pack + draft), setup guide reorder, inbox declutter,
  earlier review request, after-submit "what happens next".
- D. Evidence packet PDF (pdf-lib) per dispute, download from the dispute page.
- E. Card-network reason codes (Visa/MC/Amex/Discover map), Visa CE 3.0 check, `/reason-codes/*` SEO pages.
- F. SEO content: pillar page "just got a chargeback", `/tools/should-i-fight`, example letters on guides,
  comparison page, canonical/lastmod/breadcrumbs, landing nav + install domain normalization.
- G. Reliability (from the risk advisor, re-verified against the merged code): ambiguous submit outcome, pack
  allowance race across disputes, draft version race, stale-payload regression helper, GDPR gaps (redaction during
  in-flight build, export purge, dedupe, last4), late uninstall / shop-redact after reinstall, draft plan_limit code and
  AI time cap, SQLite WAL + busy_timeout + backup recipe, tenant-isolation table test, CI workflow + GraphQL check.
- I. Demo that converts: install button, guided tour, deep links from guides, first-party funnel counters (`/ops/funnel`).
- Cleanup agent (behaviour-preserving, small commits) in files no builder owns.
- Platform engineer: process/load checks after every wave.

Advisor recommendations not taken in wave 1 (candidates for wave 2): split hot files (handlers, DisputeView,
evidence.ts), CI workflow + GraphQL schema validation (`.graphqlrc.ts`), practice dispute inside the embedded app,
outcome benchmarks, prevention insights page, bulk triage, upgrade-at-moment-of-value on Free, SQLite WAL/busy_timeout.

## Wave 2 and the scale-up (16:00)
Owner asked for 15+ agents. Wave 2 items came from a 4th Fable advisor (product) plus the wave-1 leftovers above.
Schema for wave 2 added once by the lead (0029e2b, migration `20261210180000_wave2_fields`): `Shop.aiTrialUsedAt`,
`Shop.timezone`, `Dispute.outcomeEmailedAt`.
- Local builders (sietchtabr, own worktrees): W2-1 outcome emails (merged), W2-3 practice dispute in the app,
  W2-4 bulk triage (merged), W2-6 outcome benchmarks (merged), W2-7 funnel cohorts (merged), cleanup round 2.
- Remote builders on giedi-prime (T3 project "storepilot (push/dec10 remote)", clones `~/fast-work/sp-<track>`,
  bare `~/fast-work/sp-base.git` updated from bundles; they commit locally there, never push; the lead fetches with
  `git fetch giedi-prime:fast-work/sp-<track> <branch>`): W2-2 Free AI trial + plans copy, W2-5 attach packet to
  Shopify + PDF polish, W2-9 prevention insights, W2-12 SEO guides batch 2 + glossary, W2-14 public pages a11y/mobile.
- Fable review squad (4 × `claude-fable-5-2`, effort max), each over part of `8c414f1..HEAD`, writing tests for every
  real bug: R1 jobs/sync/webhooks/GDPR/billing, R2 evidence/letters/AI (bank-facing), R3 emails/deadlines/scheduler,
  R4 routes/security. Bugs in files a builder owns come back as failing tests + patches.
- Workflow sweep (7 read-only agents + 1 skeptic): embedded inbox/detail, settings/plans/stats, demo funnel, public SEO,
  DB perf, copy consistency, failure UX.
- Later: W2-8 shop time zone in letters/emails (fields exist; WIP ideas on 71f000e), W2-10 listing screenshots +
  walkthrough, CE 3.0 in the AI prompt, packet route as a resource route, PracticeLink in Inbox empty state + setup guide.

## Wave 2 risk/merge review (Fable, effort high, read-only, on the wave-1 merge)
10 findings, routed to the Fable review squad to verify + fix with tests (results land under "Changes to test"):
1. Deadline digest always says "the evidence pack and a draft are waiting" (false on Free/Growth, and on Pro before the
   job runs) → R3. 2. Submit refused ("Shopify hasn't opened an evidence form") until the queued job fills `evidenceId`
   → R1. 3. Prepare racing auto-draft writes two drafts (autoDraftIfDue doesn't hold `prepare:<id>`) → R1. 4. Job lease
   (5 min) can expire mid-draft, no heartbeat → R1. 5. Arrival email can go out before the re-read (no order name) → R3.
6. `created` flag lost if enqueue throws then redelivery → R1. 7. `JOBS=inline` strands failed jobs → R1.
8. Customer redact keeps `customerHistory.recent` → R1. 9. Job rows survive shop/redact → R1. 10. `/demo/install`
   writes a FunnelEvent on every GET → R4. Checked fine: migrations vs schema, old snapshots, demo inline path,
   shop scoping of new queries, Polaris booleans, welcome email.

Full gate on 777635e (W2-6 merged): typecheck ok, migrations ok, unit 629/629, integration 252/252.
After W2-4/W2-3/W2-2 + practice links: typecheck ok; targeted unit + integration (handlers-ui, activation, practice,
ai-trial, bulk-prepare) 52/52.

Owner rule from 16:45: keep the branch landable — builders commit each finished piece, hold at most one unmerged item,
end their turn per slice; the lead merges on report and updates this file with each merge (added to BUILDER_RULES.md).

## Platform engineer findings
- Wave 0 (15:00): nothing hung or orphaned, nothing killed; one build/test at a time; load 0.8/8 cores, 21 GB free.
  Not ours: a uoft-index `next dev` (1.3 GB, up 1d10h) — mentioned to the owner.
  Advice adopted: targeted vitest files only, typecheck once per batch, no dev servers, one full run at the end.

- **15:15 sietchtabr restarted from overload** (load 150, memory full): six project pushes ran ~15 full tsc/eslint/vitest
  at once (StorePilot 4). Background test runs of 5 builders were killed; they were woken and re-ran checks.
  Changes made (15:20):
  - `/home/pippin/.t3/worktrees/storepilot/bin/sp-check <cmd>`: rsyncs the worktree to giedi-prime
    (`~/fast-work/storepilot-<worktree>`, no node_modules/.git/build/sqlite), installs deps there once, runs the
    command in one of 3 StorePilot slots (flock; giedi-prime is shared with Legacy Siege, max 7 heavy there).
    Remote runner: `bin/sp-run.remote.sh` (copied to `giedi-prime:~/fast-work/sp-run.sh`).
  - `bin/sp-heavy <cmd>`: local fallback, `flock /tmp/storepilot-heavy.lock nice -n 10`.
  - Builder rules moved out of /tmp (wiped by the restart) to `/home/pippin/.t3/worktrees/storepilot/BUILDER_RULES.md`:
    no tsc/vitest/eslint/build on sietchtabr, only touched test files, typecheck once per batch, no sleep loops.
  - The lead runs one gate per merge (typecheck + unit + integration) on giedi-prime.
- **15:23 platform engineer re-run** (post-crash, extended brief): nothing of ours heavy on sietchtabr any more (all
  StorePilot checks were ssh wrappers); sietchtabr load 105 then came from other projects (Extensions had no lock:
  ~5 vitest + 2 eslint + tsc at once; clockwork/uoft-index queued on their locks). sp-check worked but a 0.2 s test
  took 13.6 s waiting for a slot behind cold typechecks. Builders re-read the rules/helper each time; one ran the same
  typecheck twice. Applied (15:25):
  - `sp-check pnpm typecheck` → incremental tsc on giedi-prime (`.tsbuildinfo` kept there; rsync excludes it).
  - vitest capped at `--maxWorkers=2` per slot; 4 slots (was 3), wait on whichever slot frees first (not random).
  - sp-check prints "all slots busy, waiting (don't re-run)" and "exit N, took Ns"; ssh keepalives (one gate had died
    with ssh exit 255 and no output).
  - BUILDER_RULES: run sp-check once, `| tail -30`, never call vitest/tsc directly.
  - `bin/sp-gate` (adapted from clockwork's remote-gate.sh): lead's per-merge gate on giedi-prime, one line per check
    (typecheck, migrations-vs-schema diff, unit, integration) and the tail of failures only.
  - Not ours, for the owner: Extensions project needs a heavy lock; ~19 old `~/sp-wt-*` worktrees from Dec 3 and the
    idle `t3/codebase-cleanup` worktree can be removed with the owner's OK (branches unpushed: keep the branches).

- **15:40 gate fixes:** sp-check takes a per-worktree lock (a second sp-check from the same worktree re-synced the
  schema mid-gate → 87 false integration failures); sp-gate's migrations check uses a unique `/tmp/sp-shadow-*.sqlite`
  shadow DB (a stale `file:./` shadow gave P3006 "table Session already exists"). Remote rules for giedi-prime builders:
  `/home/pippin/.t3/worktrees/storepilot/REMOTE_BUILDER_RULES.md` (also in `giedi-prime:~/fast-work/`).

- **16:45 platform engineer (wave 2):** no StorePilot heavy check on sietchtabr since ~15:25 (before then 9 worktrees
  and the lead ran tsc/vitest locally: 5-20 times each); sietchtabr load came from clockwork/extensions. giedi-prime
  load 10 vs 7: StorePilot 2 of 4 slots, plus an a11y builder's Chrome + server outside any slot, plus Legacy Siege and
  an agentweb fleet bench that isn't assigned to giedi-prime (told the lead/owner). 16 pnpm installs in 12 minutes after
  a lockfile change. Applied: 3 slots (`SP_SLOTS`), installs serialized (`flock /tmp/storepilot-install.lock`),
  Chrome/servers/audits must run inside a slot (REMOTE_BUILDER_RULES), "never repeat an identical check" (BUILDER_RULES).
  Not needed: worker caps already live in vitest.config.ts (2) and vitest.integration.config.ts (1 file at a time).
  To clean with the owner's OK: ~13 finished StorePilot worktrees + their giedi-prime rsync copies (~7 GB).

## Changes to test (merged into `push/dec10`)

### Cleanup (branch `t3/cleanup-unused-code-docs`, merged a7312f5) — behaviour unchanged
- 9693c18 one `apiVersion` constant in shopify.server.ts (keep in step with shopify.app.toml).
- 1efb645 / 3e6f674 / b53c960 style-only: scopes_update webhook, auth routes, cron.deadlines header comment.
- 2525719 DIRECTION.md: Pro includes deadline alerts; webhooks also registered over the API.
- cafcf87 `app/lib/disputes/status.ts` is the one map of status labels (UI + CSV; format.ts re-exports it).
- 5a3186e `StoreContext.actor` comment mentions "staff".
- Test: `test/unit/csv.test.ts`, `format.test.ts`; integration `merchant-ux.test.ts`. In /demo: CSV Status column.
- Candidates found for later (in files builders own now): `OPEN_STATUSES`/`CLOSED_STATUSES` unused in records.server.ts;
  `ComplianceTopic` unused in gdpr.server.ts; `PaidPlanName` unused in billing/plan-names.ts; DisputeView hardcodes field
  limits (use `fieldLimit()` / `NOTES_LIMIT`); `.graphqlrc.ts` + `@shopify/api-codegen-preset` unused unless track G uses
  them; `prettier` devDep has no script; `@shopify/app-bridge-types` in tsconfig types but not in package.json;
  `days-left.test.ts` could merge into `deadline.test.ts`; errors.ts says "talking to Shopify" for DB errors too (copy).

### Durable job queue, fast webhooks, hourly reconcile (track A, branch `t3/durable-dispute-job-queue`)
- `Job` table (migration `20261210100000_job_queue`), `app/lib/jobs/{queue,worker,dispute-jobs,reconcile,admin,types}`.
  `webhooks.disputes.tsx` → `acceptDisputeWebhook` (store from payload, enqueue `dispute.process` deduped on the
  webhook id, else topic+dispute+state) → 200. The job re-reads from Shopify, builds the pack, auto-drafts (skips if a
  draft exists). Retries 30 s, 1 min, 2 min…, failed after 5; lease `lockedUntil` so a crashed job reruns once.
  Hourly `reconcile` (JobLock `reconcile`) re-reads open/under-review disputes per installed shop via
  `unauthenticated.admin` (`jobs/admin.server.ts`). `handleDisputeWebhook` still runs inline for the demo.
  `/healthz` shows job counts + oldest queued age. Env `JOBS=off|inline` (INSTALL.md "Background jobs").
- Test: integration `jobs-queue` (10), `jobs-webhook` (7), `jobs-reconcile` (6), plus `sync-edge-cases`, `loop`,
  `webhooks-gdpr-billing`, `demo*`, `job-lock`. /demo: simulate new dispute / bank decisions still instant.
- Risks: webhook payload write + job re-read can log two activities if they disagree; one worker, so a long reconcile
  delays auto-drafts; reconcile doesn't discover disputes whose create webhook was missed (full sync does).
  **Dev store:** offline token for `unauthenticated.admin`, `webhookId` present from `authenticate.webhook`, real
  response time, reconcile against the live API.

### Lifecycle emails (track B, branch `t3/free-dispute-emails`)
- `plans.ts`: `alertStages` + `planAlertStage()` replace the `deadlineAlerts` boolean. Free: arrival + last day;
  Growth/Pro: arrival + 7/3/1 days. The first email about a dispute always goes out whatever stage it's first seen at.
  HTML version of every email (`textToHtml`), settings link at the end. Welcome email once per shop after the first
  sync (`alerts/welcome.server.ts`, `Shop.welcomeSentAt`, migration `20261210110000_welcome_email`, key
  `welcome/<shop id>`), skipped for demo/uninstalled/opted-out (both switches off)/no address/installed >7 days ago.
  Loader field `planHasAlerts` → `planAllReminders`.
- Test: unit `alerts`, `summary-email`, `listing`, `email-transport`; integration `alerts`, `summary`, `job-lock`,
  `welcome-email`. /demo/settings on Free: banner "Your Free plan emails you when a dispute arrives and on its last
  day…", alerts switch enabled; /demo/billing plan bullets.
- **Expect on deploy:** every existing Free shop with alerts on gets one digest of its open disputes in the first
  hourly run (never emailed before); new installs get the digest + welcome in their first run.
- Unverified: HTML rendering in a real inbox (one real Resend send); settings link needs `SHOPIFY_API_KEY`.
- Owner: privacy page names alerts + monthly summary, not the welcome email; GROWTH_PLAN/DIRECTION still say alerts
  are paid-only (history).

### Activation: answer the first dispute (track C, branch `t3/first-dispute-activation`)
- Inbox "Answer this one first" card (`AnswerFirst` in Inbox.tsx: nearest deadline, ties → larger amount) with
  "Prepare response" → detail intent `prepare` (own claim `prepare:<id>`, builds pack if needed + drafts once, keeps
  an existing draft, `plan_limit` on Free when out of packs, refuses locked/other shop). Setup guide: "Get your first
  dispute answered" first; "Use <shop email>" (`use_shop_email` inbox intent). One banner max (due today > due within
  3 days > past deadline > lost unanswered). No Status column on Needs response; Sync moved to secondary; Free
  wording "Disputes you can prepare this month: N of 3". Review ask after first win OR second submission.
  `SubmittedBanner` after submit (what was sent, 60-75 days, "Answer the next one: #…" via `nextOpenDisputeId`).
- Test: unit `onboarding`, `review-request`; integration `activation` (18), `onboarding`, `handlers-ui`, `submit-claim`.
  /demo: card → Prepare → lands on dispute with a draft; back → "Review response"; clear support email in settings →
  guide offers "Use <email>"; submit #1041 → banner + next link.
- Risks: card posts to `${base}/disputes/:id` then navigates (check inside the admin iframe); listing shot 01 changes;
  walkthrough selector changed to "Response submitted to the bank" (not run). Submissions counted from drafts only.

### Card-network reason codes, Visa CE 3.0, /reason-codes (track E, branch `t3/reason-code-guides-ce3`)
- `app/lib/disputes/network-codes.ts`: 36 Visa/MC/Amex/Discover codes, all `reviewed: false`, `lookupNetworkCode()`
  ("10.4", "Visa 10.4", "MC 4853", "visa-10-4"). Earlier-orders query adds `name`, `clientIp`,
  `shippingAddress{address1 zip countryCodeV2}`; the pack keeps only name/date/flags (undisputed, same IP, same address),
  no IPs or addresses. `visa_ce3` check (Visa 10.4, or fraud with no code on a Visa card): ≥2 orders 120-365 days old,
  undisputed, paid, fulfilled, same IP AND same address → strong (+20); fewer → weak (0). Template paragraph cites them;
  the AI prompt does not know CE 3.0 yet. Dispute page "Network code" row links to `/reason-codes/<slug>`.
  `/reason-codes` index (lookup box) + 36 pages (Article + FAQ JSON-LD), sitemap, guides footer link.
- Test: unit `network-codes`, `visa-ce3`, `evidence`, `template`, `guides`, `normalize`, `fix-hints` (259 passed);
  integration `demo`, `loop` (fixtures changed). /demo #1044: CE 3.0 strong with 3 orders, paragraph in the letter, link
  to /reason-codes/visa-10-4 (score rises: listing shot 02 changes). #1047 (MC 4837): no CE 3.0 item.
  /reason-codes: "Mastercard 4853" redirects, "zzz" → "no page yet".
- **Owner proofread:** every code's wording; CE 3.0 rules (window, data points, same-card requirement not checkable);
  MC 4855/4860 still in use? Discover NF/UA05 left out. **Dev store:** `clientIp` + `shippingAddress` on earlier orders,
  query cost.

### Guided demo + funnel counters (track I, branch `t3/guided-demo-install-funnel`)
- Demo bar: "Install on my store" (→ `/#install`, or `SHOPIFY_APP_STORE_URL` if https), "Pretend a new chargeback
  arrives", "Skip ahead: the bank decides", "Start over", tooltips. Tour strip (`app/lib/demo/tour.ts`, pure): open the
  recommended-fight dispute → decide → edit → submit → bank decides → "That's the whole loop" + plan prices; close sets
  cookie `sp_tour`. `/demo?reason=<slug>` opens the matching dispute (`demoLinkFor()` in `app/lib/demo/links.ts`, not
  yet used by guides/tools). `FunnelEvent` (migration `20261210160000_funnel_event`), `track()`, events demo_opened,
  demo_submitted, demo_install_clicked (`/demo/install` redirect), `/ops/funnel` (Bearer CRON_SECRET; 404 unset, 401
  wrong), prune >180 days. mock-admin gains an `onSubmit` hook. Privacy page names `sp_tour` + anonymous counts.
- Test: unit `demo-tour`, `privacy-copy`, `demo-visitor`, `mock-admin-calls`; integration `funnel`, `demo`,
  `demo-isolation`, `demo-guards`. Browser (not done): bar wrap at phone width, tooltips, tour steps, `?listing=1`
  hides bar+tour, `/demo?from=guide&reason=duplicate-charge`.
- Risks: cookieless scripts count a demo_opened per request (crawlers excluded); layout loader adds 3 small queries.

### SEO content engine + landing install path (track F, branch `t3/chargeback-seo-install-flow`)
- `app/lib/seo.ts`: `pageMeta` (canonical + og:url), `PAGE_UPDATED`, Article (dates, Organization author, image),
  BreadcrumbList, `sitemapFrom` with lastmod. Pillar `/guides/shopify-chargeback-what-to-do` (long-form sections),
  featured on /guides and the landing page. "Example response letter" (letter tool output + copy) on every reason guide.
  `/tools/should-i-fight` (`app/lib/should-i-fight.ts`: ticked boxes → synthetic order scored by the real
  `checklistFor()`/`assess()`, so thresholds stay in sync; works without JS). `/compare/percentage-fee-chargeback-services`
  (calculator, no competitors named). Landing: top nav, `normalizeShopDomain` (`_index/shop-domain.ts`; accepts
  `x`, `x.myshopify.com`, admin URLs) and the form now posts to `/?index` which redirects to `/auth/login?shop=`,
  "Where do I find this?", "What happens after you install", tools section. Shared `SiteNav`/`FooterNav`
  (`_index/site-nav.tsx`; lead added "Reason codes" to the footer when merging with track E).
- Test: unit `install-domain`, `seo`, `guides`, `landing-jsonld`, `inline-styles`, `letter-tool`, `should-i-fight`,
  `calculator`, `web-component-booleans`. Browser (not done): `/`, `/guides`, pillar, `/guides/fraudulent` example letter,
  `/tools/should-i-fight` with and without JS, `/compare/...` without JS, `/sitemap.xml` lastmod, one canonical per page.
- Risks: landing form posts to `/?index` now (auth redirect needs real app credentials); should-i-fight checkbox state
  after changing order type. No canonical on /demo and /privacy yet.
- **Owner proofread:** fee wording ("depends on your country"), "Shopify takes the amount and fee as soon as the
  dispute opens", the Shopify admin steps, where AVS/CVV/IP show in admin, "usually 7 to 21 days", decisions "weeks, up
  to a couple of months", "often 20 to 25%" for percentage services, the after-install strip.

### Evidence packet PDF (track D, branch `t3/dispute-evidence-packet-pdf`, merged 1ee7b55)
- `app/lib/disputes/packet/` (model.ts pure; render.server.ts with pdf-lib 1.17.1; packet.server.ts response),
  routes `app.disputes.$id.packet[.]pdf.tsx`, `demo.disputes.$id.packet[.]pdf.tsx`, "Evidence packet" section on the
  dispute page (PacketDownload.tsx). Sections ordered per reason; internal data (order note, staff comments, fraud
  analysis, tags) never included; Letter for USD/CAD/MXN else A4; Latin-1 fonts only (CJK/Cyrillic → "?").
- Test: `sp-check pnpm exec vitest run test/unit/packet-model.test.ts test/unit/packet-render.test.ts`;
  `sp-check pnpm exec vitest run -c vitest.integration.config.ts test/integration/packet-route.test.ts` (4/4: own shop
  PDF, other shop 404, no pack 404, erased 410).
- Demo: build #1041 → "Download evidence packet (PDF)" → evidence-1041.pdf (lead read the 4-page sample: clean).
  Also #1047 fraud, #1045 credit not processed, #1039 subscription, #1043 inquiry; no button before a pack exists.
- Risks / follow-ups: route is a child of `app.disputes.$id` in flat routes (should be a resource route; hit it for real
  in /demo); a section heading can be left alone at a page bottom (keep-with-next); #1047's packet states AVS/CVV "N"
  plainly (true, but merchants may upload evidence that hurts them); non-Latin names need an embedded font
  (`@pdf-lib/fontkit`). **Dev store:** download inside the admin iframe; automatic attach via staged upload +
  `disputeEvidenceUpdate` file slot is not built (API flow unverified).

### Reliability (track G, branch `t3/reliability-hardening`, merged 488b45a) + wiring (4015f46)
- e396d77 a submit whose result is unclear (timeout/5xx) re-reads the dispute from Shopify before saying failed.
- 9f8d0c8 first-pack allowance claimed in a transaction (`claimFirstPack`/`releaseFirstPack`): two disputes built at
  once on Free can't both use the last pack. Known gap: if one build fails while a second build of the *same* dispute
  runs, that pack can go uncharged.
- d8e6150 createDraft retries a P2002 version clash up to 3 times.
- 92371b2 `app/lib/disputes/merge-update.ts`; **wired by the lead in 4015f46** into `upsertDispute` in sync.server.ts:
  late/out-of-order payloads never move a dispute back from WON/LOST or blank fields an earlier read filled.
- e0e1233 GDPR: redaction re-checked at write time (a build finishing after shop/redact writes nothing), data request
  dedupe, last4 scrubbed, shop/redact after a reinstall is recorded "skipped"; `purgeOldPrivacyExports` (30 days)
  **scheduled by the lead in the hourly worker tick** (worker.server.ts, logs `[gdpr] cleared old data request exports N`).
- abf63f8 an uninstall webhook older than `installedAt` is ignored (reinstall race).
- f4f9d1a draft keeps the `plan_limit` code; AI draft 40 s per attempt, 1 retry, 45 s cap.
- 53d8674 SQLite WAL + `busy_timeout=5000`; backup recipe in INSTALL.md (`sqlite3 .backup`, not cp, under WAL).
- a307c3a tenant-isolation table test; uninstall-race test; 041c907/1c276cb `.github/workflows/ci.yml` (actions pinned
  by SHA) and `pnpm graphql:check` (12/12 operations valid against Admin API 2026-10).
- Test: `sp-check pnpm exec vitest run -c vitest.integration.config.ts test/integration/{sync-edge-cases,gdpr-hardening,jobs-webhook,jobs-reconcile,review-fixes}.test.ts`
  (51/51 after wiring); `sp-check pnpm graphql:check`. Dev store: uninstall + reinstall within a minute, check the shop
  stays installed; send a GDPR data request twice → one export.

### Funnel cohorts (W2-7, merged 1139c24)
- `/ops/funnel` (Bearer `CRON_SECRET`) gains `app`: weekly install cohorts for 12 weeks (installed → first pack → first
  submit → first win), totals, `?format=csv`. `app.note` says shop/redact deletes rows, so old cohorts shrink.
- Test: `curl -H "Authorization: Bearer $CRON_SECRET" http://<host>/ops/funnel?format=csv` on a dev DB with demo data.

### Outcome emails (W2-1, merged 7107ef7)
- `app/lib/alerts/outcome.server.ts`, run by the hourly scheduler after alerts/welcome: one email per shop when the bank
  decides disputes (won/lost, money kept), only for outcomes finalized after install and within 30 days; marks
  `Dispute.outcomeEmailedAt`; Resend key `outcome/<shopId>/<sha256(address|ids)>`. Lines added to SettingsView,
  privacy page, README.
- Test: `sp-check pnpm exec vitest run -c vitest.integration.config.ts test/integration/outcome-emails.test.ts`.
  Dev store: win a test dispute → one email within the hour, not repeated next hour.
- Risks: month wording is UTC (W2-8 time zone not done); disputes later redacted are still counted (no customer data in
  the email).

### Outcome benchmarks on the dispute page (W2-6, branch `t3/dispute-outcome-benchmarks`, merged 777635e)
- "How disputes like this went" under the recommendation (`app/components/dispute/Benchmark.tsx`): the shop's own
  record on this reason (answered won/lost/pending, money kept in shop currency, other currencies listed apart,
  unanswered losses), up to 3 evidence lines ("Delivery confirmation: 1 of 1 won when you had it", "This one has it"),
  and a cross-store win rate only with ≥5 non-demo stores and ≥20 decided answered disputes (store ids dropped).
  `reasonHistory`/`crossStoreRate`/`benchmarkLines` in stats.ts, `disputeBenchmark` in views.server.ts. Privacy page
  paragraph added.
- Test: `sp-check pnpm exec vitest run test/unit/stats.test.ts`; integration `test/integration/benchmarks.test.ts` (7).
- Demo: open "product not received" → "You've won 1 of 1 …"; open fraudulent → "You lost 1 dispute of this kind you
  didn't answer"; duplicate → no box. Not checked in a browser yet.
- Risks: cross-store groupBy scans by reason+status across all stores (fine now; add an index when Dispute is large);
  one extra DB round trip per detail page.

### Bulk triage: Prepare all + Accept small ones (W2-4, branch `t3/bulk-dispute-triage`, merged d246669)
- `app/lib/disputes/prepare.server.ts` `prepareDispute(ctx,id)` (shared by the card's Prepare and the new
  `dispute.prepare` job; takes `prepare:<id>` claim, keeps existing drafts). Inbox bar on Needs response (≥2 open, no
  search): "Prepare all (N)" queues jobs nearest deadline first, skips ones already queued, counts packs already promised
  to queued jobs; leftovers → "Preparing 3. 4 more need Growth." "Accept N small ones" (ACCEPT recommendation, under the
  shop's minimum, same currency) with inline confirm, marks Accept locally, sends nothing to Shopify. Rows show
  "Preparing…"; the inbox revalidates every 4 s while jobs are active. Demo / `JOBS=inline` run the jobs in the request.
- Test: `sp-check pnpm exec vitest run -c vitest.integration.config.ts test/integration/bulk-prepare.test.ts test/integration/activation.test.ts`.
- Demo: Prepare all (8) → every row gets a score + draft at once. Accept bar needs an ACCEPT under the minimum: raise the
  minimum in Settings, rebuild a weak dispute, then Accept → Cancel (nothing changes) → Accept → confirm.
- Dev store: background path via offline Admin API; Free store with a backlog → plan_limit banner with "See plans".
- Risks: in the demo a job that loses the claim race retries 30 s later without the in-memory Admin API, so that row
  shows "Preparing…" then no draft (Prepare all offers it again); job activity is logged as "system".

### Practice disputes inside the embedded app (W2-3, branch `t3/embedded-practice-disputes`, merged 19c6908; links 5290ebf)
- `/app/practice`: the real Inbox and DisputeView on a per-shop sample store (`practice-<sha256(domain)[:32]>.storepilot.local`,
  `isDemo`), banner "Practice mode: sample disputes, nothing is sent to Shopify or the bank" with New sample chargeback /
  Skip ahead: the bank decides / Reset practice / Back to your disputes (`app.practice.simulate.tsx`). CSV and packet
  routes too; `app.practice.$.tsx` sends settings/billing links to the real pages. Practice stores skip the demo seed
  rate limit, never write funnel events, never email, and work with `DEMO_MODE=off`. Swept after 12 h / a day idle.
- Lead wiring (5290ebf): the empty real inbox shows "Practice on sample disputes" (was: "See a sample dispute" → /demo in
  a new tab); the setup guide links to practice once the first-dispute step is done or absent. Not in the demo/practice.
- Test: `sp-check pnpm exec vitest run -c vitest.integration.config.ts test/integration/practice.test.ts test/integration/demo-isolation.test.ts test/integration/demo.test.ts`
  (20: 401 without session, one store per shop, full loop, real shop untouched incl. usage/CSV/funnel/emails, reset only
  your own, sweep never removes a real shop, other shop's practice dispute unreachable).
- Dev store: open /app/practice, press all three banner buttons (fetch with session token), download CSV + PDF, load
  `/app/practice/disputes/<old id>` as a full page (should land on the practice inbox still signed in), check the empty
  inbox button and the setup-guide link. Decide whether practice "Settings" should open real settings.
- Copy to check: fixture store name shows; actor `demo@storepilot.app`; heading "Disputes"; "Sync from Shopify" in
  practice only re-syncs samples.

### One free Claude draft on Free + plans copy (W2-2, branch `t3/free-ai-draft-trial` from giedi-prime, merged aab635f)
- `draft/ai-trial.ts` (rule) + `ai-trial.server.ts`: `claimAiTrial` sets `Shop.aiTrialUsedAt` with `updateMany where null`
  before calling Claude (one winner among concurrent drafts); `returnAiTrial` on fallback/timeout/rejection/save error.
  Free's trial uses Growth's model. Demo never calls Claude unless `DEMO_AI=on`.
- Dispute page `AiTrialNote.tsx`: after the trial draft an info banner + See plans; later Free template drafts say
  "Growth would have Claude write this one". Plans page: Growth "Most stores choose this", "Pays for itself with one win
  over $29"; "Claude writes every response" (Pro: "with a stronger model"); Free "Template drafts, plus one free draft
  written by Claude". README plan table + `docs/APP_STORE_LISTING.md` match; `listing.test.ts` checks no plan names a model.
- Test: `sp-check pnpm exec vitest run test/unit/ai-trial.test.ts test/unit/listing.test.ts` and integration
  `test/integration/ai-trial.test.ts` (9: exactly one AI draft, 3 concurrent → 1 Claude call, error/refusal/rejection
  return the trial, no key keeps it, paid plans never touch it, demo calls Claude 0 times).
- Needs a real key: quality of the trial draft; real 45 s timeout returning the trial. Store downgraded from Growth that
  never used the trial still gets one (accepted).

### Cleanup round 2 (branch `t3/remove-merge-duplication`, merged 5580095) — behaviour unchanged except demo links
- Removed: unused `PaidPlanName`, `FIGHT_REASONS`; `days-left.test.ts` folded into `deadline.test.ts` (8 cases kept).
- Deduped: DisputeView limits from `fieldLimit()`/`NOTES_LIMIT`; `networkCodeJsonLd` via `jsonLd()`/`ORGANIZATION`;
  reason-code meta via `pageMeta()` (adds `og:url`, `og:site_name`); calculator, letter tool, reason-code pages use the
  shared `FooterNav` (optional `className` keeps the letter tool footer hidden in print); one `dollars()` in
  lib/calculator.ts; guide dates via `formatDay()`; one `plural()` in alerts/email.server.ts.
- Copy: landing "Every plan emails you too"; deadlines guide says every plan gets arrival + last-day emails; DIRECTION.md
  and README code map updated.
- Behaviour change (allowed): demo buttons on guides/reason codes/tools use `demoLinkFor()` → `/demo?...&from=guide|tool&reason=…`
  opens the matching demo dispute. `from=` counts in /ops/funnel will jump.
- Test: `sp-check pnpm exec vitest run test/unit/{deadline,demo-tour,network-codes,seo,guides,letter-tool,calculator}.test.ts`.
  Click `/guides/fraudulent` → Try the live demo → fraudulent dispute; `/reason-codes/visa-10-4` → same; on
  `/tools/should-i-fight` pick Duplicate → duplicate dispute. Print-preview the letter tool: no footer.
- Left for later: `safeHttpUrl` duplicated (components/format.ts and packet/model.ts); reason-code pages lack TopNav;
  exports only used in their own file; unused `OPEN_STATUSES`/`CLOSED_STATUSES` (records.server.ts), `ComplianceTopic`
  (gdpr.server.ts); unused `.graphqlrc.ts`/`@shopify/api-codegen-preset`(?), `prettier` devDep with no script,
  `@shopify/app-bridge-types` in tsconfig but not package.json; errors.ts says "talking to Shopify" for DB errors.

### Prevention insights page (W2-9, branch `t3/prevention-insights` from giedi-prime, merged 0e87003)
- `/app/insights` and `/demo/insights` (nav link in both). Pure model `app/lib/disputes/insights.ts` over the last 12
  months: reason mix (count + amount per currency, never summed across currencies), repeat disputers by order name (no
  emails/customer ids), top 5 products ("only disputes with an evidence pack (x of y)"), shipping countries, sales
  channels, median days order→dispute, win rate by reason; one prevention step per insight linking an existing guide.
  Query `insights.server.ts` shop-scoped, capped at 5,000 rows. Free sees the top 3 reasons + upgrade banner only
  (nothing else sent to the page). Plan flag `insights`; `INSIGHTS_FEATURE` line on Growth and Pro (merged with W2-2's
  plan copy by the lead). Not yet in README plan table / APP_STORE_LISTING (cleanup r3 checks docs).
- Test: `sp-check pnpm exec vitest run test/unit/insights.test.ts` and integration `test/integration/insights.test.ts`
  (other shop never visible, Free gating, demo shows data). Lead check after merge: typecheck + 8 unit files + insights/ai-trial integration green.
- Demo: Insights → 10 disputes, fraudulent on top with the AVS/CVV step, 8 of 10 with a pack, median 14 days, Insulated
  Camp Mug + Ultralight Tent 2P top products, country tip without a country (all US). Switch to Free → preview + banner.
- Not verified: visual check; embedded `/app/insights` in a dev store; guide links open a new tab from the admin frame.
- Also in this merge: `.tsbuildinfo` (sp-run's incremental cache) had been committed by two remote builders; now untracked
  and in .gitignore and every giedi-prime clone's .git/info/exclude.

### Evidence packet PDF polish (W2-5 slice 1, branch `t3/attach-evidence-packet` from giedi-prime, merged d657561)
- render.server.ts: a heading only starts on a page if the first 3 lines of what follows fit (keep-with-next, per
  content kind); table rows taller than the space left split across pages with the header repeated; Cyrillic, Greek and
  letters like Ł/Đ/ı transliterated to Latin (CJK/Arabic/emoji still "?"); optional `onDraw` hook for layout tests.
- Research `docs/EVIDENCE_FILES.md`: on Admin API 2026-10 there is no way to attach a new file to dispute evidence
  (staged upload exists, evidence file fields only reference existing files). 2027-01 adds `uploadedFiles` with scope
  `write_shopify_payments_dispute_file_uploads` (every store must re-approve). Limits: PDF/JPEG/PNG, 4 MB total per
  dispute, 50 pages per file. **Owner decision:** whether to add that scope after 2027-01 is stable.
- Test: `sp-check pnpm exec vitest run test/unit/packet-render.test.ts test/unit/packet-layout.test.ts test/unit/packet-model.test.ts` (40).
  Demo: download #1041 and #1047 packets; check no heading sits alone at a page bottom; a long table splits cleanly.
- Next (slice 2, in progress): attach flow behind `ATTACH_PACKET=on` (off by default), only those calls on 2027-01.

### Public pages a11y/mobile (W2-14 slice 1, branch `t3/public-pages-a11y-mobile` from giedi-prime, merged e48bce8)
- `PublicPage` frame in `_index/site-nav.tsx` (skip link, header, one `<main id="main">`, footer; FooterNav inside the
  footer, keeps cleanup r2's `className`). Shared CSS for every public page: 3px focus ring, dark-mode buttons with dark
  text (white on blue was 2.8:1), underlined in-paragraph links, 44px tap targets, no overflow at 320-375px, tables
  scroll in their own box. Landing on the frame; hero screenshot has width/height + async decoding.
- New `test/unit/public-a11y.test.ts` (server-renders pages: one h1, heading order, landmarks, skip link, labels, img
  alt+size); only `/` listed until the next slices move the other pages onto the frame.
- Builder's axe run on `/` (prod build, headless Chromium on giedi-prime): violations 1 light / 4 dark → 0 at 360, 375
  and dark; tap targets <44px 21 → 0; visible focus 0/14 → 14/14. Shots: `giedi-prime:~/fast-work/sp-a11y-shots/`.
- Test: `sp-check pnpm exec vitest run test/unit/public-a11y.test.ts test/unit/landing-jsonld.test.ts test/unit/inline-styles.test.ts`.
  By hand: Tab through `/` (skip link first), dark mode buttons readable, 360px width no sideways scroll.
- Next slices: guides; tools + calculator (should-i-fight announces one short status line); compare/reason codes/privacy
  (privacy scrolls sideways at 360px today). Also: root.tsx loads Inter from Shopify's CDN render-blocking on every page
  though public pages use the system font.

### Shop time zone, slice 1 (W2-8, branch `t3/shop-time-zone` from giedi-prime, merged 9981bdf)
- `app/lib/shop-time.ts`: `isValidZone`, `cleanZone`, `shopZone` (UTC fallback), `formatShopDate` (styles date,
  datetime, deadline, iso, month, monthShort), `shopMonthKey`, `monthLabel`, `endOfShopDay`, `startOfShopMonth`.
  Toronto, due 2026-12-11T04:59Z → "Dec 10, 11:59 PM EST"; no zone → "Dec 11, 4:59 AM UTC".
- `Shop.timezone` filled from `shop { ianaTimezone }` (SHOP_QUERY) in `refreshShopDetails` (install, re-auth, settings
  refresh, demo seed) when Intl accepts it; hourly reconcile fills a missing zone once per shop. Demo zone
  America/Los_Angeles (store ships from Bend, OR; one line in demo fixtures).
- Test: `sp-check pnpm exec vitest run test/unit/shop-time.test.ts` (16: DST both ways, Santiago midnight change,
  null/invalid) + integration `jobs-reconcile`, `webhooks-gdpr-billing` (21). `pnpm graphql:check` 12/12.
- Next: slice 2 emails + deadline labels; slice 3 letters (one line in pack.server.ts `draftCtx` approved), packet, stats months, CSV.

### SEO guides batch 2, slice 1 (W2-12, branch `t3/seo-guides-batch-2` from giedi-prime, merged c9275ba)
- `/guides/shopify-chargeback-fee` and `/guides/how-long-does-a-shopify-chargeback-take` (FAQ + closing card each);
  guides can carry FAQ, "Read more" links per section, a closing line, a demo reason; new group "Fees, refunds, fraud
  and outcomes" on /guides; FAQPage + DefinedTermSet JSON-LD builders in seo.ts.
- Tests (guides.test.ts): every guide link resolves to a sitemap page or an anchor; new guides 4+ sections, 3-6 FAQs,
  700-1300 words, no placeholders; FAQ JSON-LD parses with no `<`. Lead check after both merges: typecheck ok, unit
  (shop-time, guides, seo, public-a11y, inline-styles) 59/59, integration (reconcile, gdpr-billing) 21/21.
- **Owner proofreading:** (1) fee refund on a win — Shopify's pages disagree; the guide says both. (2) **Conflict:**
  Shopify's help center says on the due date Shopify submits the order data it has even with nothing added (inquiries
  are accepted automatically); the existing pillar + deadlines guides say an unanswered dispute "closes as lost" —
  reconcile. (3) the guide says not to expect the processing fee back after a chargeback (no source says it directly).

### Final merges at stop (16:10-16:20)
- **Fable R4 part 1** (`t3/review-request-security`, merged 23e5a8d): `/demo/install` counts a click only with a valid
  `sp_demo` cookie, not a crawler/prefetch, under `demoLimits.installClicksPerMinute` (120); everyone is still redirected.
  `app/lib/app-url.ts configuredAppUrl()` shared by seo.ts and shopify.server.ts: canonical/og/sitemap/robots use the
  configured URL (incl. Render/Fly defaults), never a client Host header. Test: `test/unit/review-r4-public-origin.test.ts`,
  `test/integration/review-r4-install-clicks.test.ts`, `funnel.test.ts` (sends the cookie now). Check: canonical tags on
  a Render/Fly deploy are https and your domain.
- **W2-12 slice 2** (merged 4c41ef2): `/guides/shopify-chargeback-vs-refund`, `/guides/friendly-fraud-shopify`; due-date
  wording in 5 places of `guides.ts` + `guides._index.tsx` now matches Shopify's help center. Test `guides.test.ts`.
- **Cleanup r3 part 1** (merged 6d1ae28): `messageOf` wording per source (Shopify / database / other; `errors.test.ts`);
  removed prettier + `.prettierignore`, `@shopify/api-codegen-preset` + `.graphqlrc.ts` (lockfile −220 packages);
  declared `graphql` and `@shopify/app-bridge-types ^0.7.4`. Test: fresh install, `pnpm graphql:check`, typecheck.
  (Strike these from the "Left for later" list under cleanup round 2.)
- **Fable R1 fixes** (`t3/review-background-data-lifecycle`, merged bd9c6a1): Pro auto-draft goes through
  `prepareDispute` and holds `prepare:<id>` (no second draft when the merchant clicks Prepare at the same moment; busy →
  job retries); a redelivered `disputes/create` still counts as new (auto-draft not lost after a failed first try); the
  disputes webhook stores a dispute even when the library gives no Admin client (stale offline token), keyed on our own
  shop row. Tests in `test/integration/review-r1-*.test.ts`. Dev store: create a dispute on Pro and click Prepare while
  the job runs → one draft.
- **Fable R3 fixes** (`t3/review-email-timing-bugs`, merged 66cf724): the deadline digest only says "the evidence pack
  and a draft are waiting" when they exist (mixed lists mark "Draft ready."); the first email about a dispute waits until
  its webhook job has run (no "No order" arrival email). Tests `test/*/review-r3-*.test.ts`.
- **W2-8 slice 2** (`t3/shop-time-zone`, merged e70b992; conflict with R3 resolved by keeping both): `dueByText(due,
  zone)` in deadline.ts; Inbox rows and the dispute page show "by Dec 10, 11:59 PM EST"; deadline/welcome emails add
  "(by …)"; outcome emails date in shop zone and "recovered in 2026" counts from the shop's Jan 1; monthly summary covers
  the shop's own month and waits until it ends there. Shops with no zone behave as before. Tests: unit deadline,
  alerts, outcome-email; integration summary (Tokyo/Toronto), welcome-email, outcome-email, merchant-ux. Risk: the
  inbox deadline cell may wrap on narrow screens (not seen in a browser).
- **W2-5 slice 2** (`t3/attach-evidence-packet`, merged a22b0d0): see "Owner decisions". `attach.server.ts` stages an
  upload, POSTs the PDF, adds it to the dispute evidence on API 2027-01 only (per-call `apiVersion` in
  admin-client.ts), never submits, takes the Submit lock, replaces an earlier copy with the same filename, refuses
  >50 pages or ≥4 MB total, explains a missing scope. Routes `/app/disputes/:id/attach-packet` + demo twin; button only
  with the flag. Tests: `test/integration/attach-packet.test.ts`, `test/unit/admin-client.test.ts`,
  `mock-admin-calls`; `pnpm graphql:check` 15/15. Risk: one extra GET per dispute page view even with the flag off.
- **W2-14 slice 2** (merged a9e6d07): `/guides` and every guide on the accessible `PublicPage` frame; 44px breadcrumbs
  and link lists; `public-a11y.test.ts` renders every guide. Builder's axe run on 4 guide pages at 360/375 light/dark:
  0 violations, no sideways scroll.

---

# Handoff: ultra pass (branch `t3/ultra-dec3`, 2026-12-03)

This session was development only. Per the owner, heavy testing (full suites, e2e,
browser walkthrough, screenshot capture, builds) was deferred to the next session.
This file is now mostly the **testing plan** for that session. Not pushed.

Baseline before any change (14:56): typecheck clean, unit 107, integration 57, e2e 12 pass.

## How to run the full check (next session)
```
cd ~/storepilot-ultra   # worktree of t3/ultra-dec3
pnpm prisma generate && pnpm prisma migrate deploy
pnpm typecheck && pnpm test && pnpm test:integration && pnpm test:e2e
pnpm build && PORT=3457 pnpm start   # then, in another shell:
BASE_URL=http://127.0.0.1:3457 pnpm walkthrough
```

## Changes to test (merged into `t3/ultra-dec3`)
_(filled in as each track is merged)_

### Listing screenshots (branch `t3/ultra-dec3-listing-shots`, merged 00e52a7)
- c023cc1 `/demo?listing=1` hides the demo bar (`app/routes/demo.tsx`); plain `/demo` unchanged.
- 389c412 `scripts/listing-shots.ts` (shot list + helpers), `scripts/listing-screenshots.ts`
  (`pnpm screenshots:listing`), `test/unit/listing-shots.test.ts`, APP_STORE_LISTING.md updated.
  Shots: 01 inbox, 02 dispute #1044 (fight 94), 03 #1047 (accept 16), 04 submit confirm on #1044, 05 settings.
- Test: `pnpm exec vitest run test/unit/listing-shots.test.ts`; then `pnpm build`,
  `RESEND_API_KEY=unused ALERTS_FROM_EMAIL=alerts@example.com PORT=3457 pnpm start`,
  `BASE_URL=http://127.0.0.1:3457 pnpm screenshots:listing` (`MOBILE=1` for 900x1600, `ONLY=<slug>` for one).
  By hand: `/demo?listing=1`, `/demo/settings?listing=1` (no bar), `/demo` (bar).
- Unverified: script never run; framing of the confirm dialog and Emails section at 900px tall;
  the `s-link[href*="/disputes/"]` locator; mobile size guess. Resets the demo store, so not against a live demo.
- Done-check: the 5 PNGs exist at exactly 1600x900; look at each one.

### Evidence/drafting bug fixes (branch `t3/ultra-dec3-bugs-evidence`, merged ddb8c5d)
Unit test files: `days-left`, `evidence`, `template`, `ai-draft`, `normalize`, `evidence-input` (all passed singly).
- dd1ed49 days left rounds down (`views.server.ts`): 2h away = "Due today", 1h past = past due banner.
  Alerts may now fire up to a day earlier. Check /demo inbox labels and the past-due banner.
- 9a73b18 evidence: delivered-with-no-date no longer uses ship date; 1 of 2 shipments delivered = weak;
  tracking on a cancelled fulfillment doesn't count.
- 1b0842f full refund = FIGHT for every reason, not overridable by the minimum amount; minimum only
  applies in the shop's currency (`shopCurrencyCode` option in pack.server.ts). Risk: changes recommendations
  on existing disputes after a rebuild.
- 27631e5 AVS U/R/S/G say "not verified"; malformed dates print "unknown date".
- 73b0ac3 template: no blank address/line items, inquiries not called chargebacks, partial refunds named,
  every bullet labelled, rare reasons get activity log + refund policy. Sparse-data test over every reason.
- 816e4fe `clip` doesn't split emoji or drop a long trailing word.
- 0017992 server-side 2000/4500 field limits, CRLF counted as one (`evidence-input.ts`).
- 2064f1d AI: evidence pack in `<evidence_pack>` with `<` escaped, address only from Shopify, empty letter
  falls back to template, formatted amounts in prompt. **Unverified with a real Claude call.**
- 6d8f979 store policies stripped of HTML (`normalize.ts`); old packs keep HTML until rebuilt.
- Known, not fixed: 3-decimal currencies (KWD) lose a digit in `toCents`; dashboard sums mixed currencies;
  letter dates in UTC.
- Owner/dev store: confirm Shopify accepts clipped text and empty fields in `disputeEvidenceUpdate`.

### Guides, one per reason code (branch `t3/ultra-dec3-guides`)
16 guides now. All in `app/lib/guides.ts` + `app/routes/guides.*.tsx`; sitemap is derived from the list.
- 590f58f every guide gets "Where it goes in Shopify's dispute evidence" (field + API name), "Read next",
  "All chargeback guides"; `/guides` index grouped ("by reason" / "inquiries, deadlines and prevention").
- 2263c9f `/guides/unrecognized-charge`, 6ded961 `/guides/debit-not-authorized` (both off the fraud guide),
  87a7767 `/guides/customer-initiated` (off general), 35a8d38 `/guides/bank-cannot-process`,
  08cdeea `/guides/incorrect-account-details`, 6a5687c `/guides/insufficient-funds` (test: every reason has a guide),
  cfe438f `/guides/deadlines`, 52c326c `/guides/prevent-chargebacks`.
- Test: `pnpm exec vitest run test/unit/guides.test.ts`; open `/guides` and each new page; `/sitemap.xml` lists 16;
  demo dispute 907 (inquiry, unrecognized) still links `/guides/inquiry`.
- Owner proofread (written from memory): deadline set by issuer/network, decisions "a couple of months",
  statement descriptor set in Shopify Payments settings, draft order invoices.

### Lock around the hourly email run + alerts fixes (branch `t3/ultra-dec3-cron-lock`, merged 5aff457)
- 1dab4eb `JobLock` table (migration `20261203174213_job_lock`), `app/lib/job-lock.server.ts`: atomic lease
  (update-if-expired or insert), 15 min TTL, extended during the run, released only by holder.
- db44132 `app/lib/alerts/scheduler.server.ts` `runEmailJobs()` used by the hourly timer and `/cron/deadlines`;
  locked → `200 {"skipped":"locked"}`; lost lease → stops with `skipped:"lease lost"`. Stages recorded after Resend
  accepts; every send has a Resend `Idempotency-Key` (`alert/<shop>/<hash>`, `summary/<shop>/<YYYY-MM>`), 409 = already sent.
  Fixes: **demo "Send test email" no longer sends (was an open relay)**; "due within 24 hours" wording; summary
  open count excludes expired/accepted/redacted; all-lost month subject; Resend 15s timeout, 429/5xx retry,
  400/422 permanent (summary marked done + activity note). INSTALL.md updated.
- Test: `pnpm exec vitest run test/unit/email-transport.test.ts test/unit/alerts.test.ts`;
  `pnpm exec vitest run -c vitest.integration.config.ts test/integration/job-lock.test.ts` (16, passed in its worktree);
  then the full integration suite, especially `alerts.test.ts` and `summary.test.ts` (edited, not run).
  Manual: with `CRON_SECRET` set, hit `/cron/deadlines` twice at once → one `{"skipped":"locked"}`.
- Risk: the "due within 24 hours" change and the days-left rounding fix (dd1ed49) both touch deadline wording;
  check alert stage selection and email text together on disputes due in 1h, 23h, 25h, 3d, 7d.
- Unverified: Resend idempotency/409 is mocked only; two real instances never tried.

### Merchant experience (branch `t3/ultra-dec3-merchant-ux`, merged 15a97e6)
Unit tests (each passed singly): `inbox-query`, `deadline`, `csv`, `fix-hints`, `timeline`, `stats`, `web-component-booleans`.
New integration test `test/integration/merchant-ux.test.ts` not run yet (shop scoping of export, filters, name search).
- 93c32d6 inbox filters Needs response / Submitted / Won / Lost / All + search (order #, customer name/email, dispute id),
  in the URL (`?tab=won&q=1046`); old `?tab=closed` still works. Demo: `/demo`, click Won, search `1046`, reload, clear.
- ea671e4 "Due today · 5 h left", banners for due within 24h and past deadline (`app/lib/disputes/deadline.ts`,
  `hoursLeft`). Demo #1046. Risk: overlaps dd1ed49 (days-left rounding) and the alerts "within 24 hours" wording;
  test all three together. (`dueLabel` in format.ts has since been removed.)
- f2de7be CSV export (`app/routes/app.disputes[.]csv.tsx`, `demo.disputes[.]csv.tsx`, `app/lib/disputes/csv.ts`):
  shop-scoped, no customer PII, formula injection neutralised, BOM. Demo: "Export CSV" → 10 rows; `/demo/disputes.csv?tab=won` → 1.
  **Owner/dev store:** download through App Bridge fetch inside the admin iframe.
- 1fdde40 settings helper text. Check `/demo/settings`.
- b905cbc evidence completeness bar + "How to fix" hints + inline "Refresh evidence" (no pack charged).
- 6994ca9 "Copy letter" with fallback. **Owner/dev store:** clipboard inside the admin iframe.
- 899eada Timeline (Shopify dates + activity). Demo: open dispute ends with deadline; `/demo?tab=won` #1022; `?tab=lost` #1019.
- 7a748fa Results by month and by reason under the inbox (`app/lib/disputes/stats.ts`). Note: sums mix currencies.
- 7a748fa/7a7bb2d walkthrough counts only dispute rows now. Run `pnpm walkthrough`.

### Sync, webhooks, billing bug fixes (branch `t3/ultra-dec3-bugs-sync`)
Tests: `test/unit/normalize.test.ts`, `test/unit/admin-client.test.ts`, `test/integration/sync-edge-cases.test.ts` (6, passed in its worktree).
- fe81032 REST webhook reasons `subscription_canceled`, `bank_not_process` map correctly (were GENERAL).
- 0c66687 `toCents` rounds 3-decimal currencies (KWD 1.235 → 124), bad amount → 0 not NaN.
- 2225459 late `disputes/update` can't reopen WON/LOST or blank dates; `initiatedAt` never changes.
- 13417ef uninstall resets plan to free.
- 66d9a3f subscription webhook downgrades only on CANCELLED/DECLINED/EXPIRED/FROZEN.
- 57fed5f throttled Admin API calls retried (1s, 2s).
- 14f37b7 racing first pack builds charge one pack.
- 756696e duplicate `disputes/create` no longer 500s.
- Owner decisions (not changed): `shop/redact` retry arriving after a reinstall wipes the active shop (guard on
  `uninstalledAt`?); late `app/uninstalled` after a quick reinstall; partial GraphQL results with protected
  customer data denied fail the whole pack. `evidenceNotes` must be covered by customers/redact (see evidence track).
- Integration tests: the config's relative SQLite path resolved to the shared node_modules' worktree; run them
  from `~/storepilot-ultra` only.

### Better drafts (branches `t3/ultra-dec3-better-drafts` + `t3/ultra-dec3-drafts-merge`, merged ed97022)
- 7bc02a1 template letters: short summary → numbered "Facts:" (cited pack values: carrier, tracking, dates, address,
  AVS/CVV, IP, card, history, refunds, policy excerpts) → request. Claims the pack can't back ("items matched
  their listing", "no cancellation request", ...) moved to `templateNotes()` shown in the "Before you submit" banner,
  now on Free-plan template drafts too.
- 464d3ed AI drafts: per-reason system prompt, `<evidence_pack>` with `<`/`>` escaped as `\u003c`/`\u003e`,
  `draftProblems()` rejects amounts not in the pack/policies, placeholders, empty letter → template fallback.
  Models unchanged (`claude-haiku-5-5` Growth, `claude-sonnet-5-5` Pro).
- 233498c conflict resolution with the evidence bug fixes; every bug-fix behavior kept (see the agent's checklist in
  the commit), one HTML stripper (`policyText` in normalize.ts).
- Test: `pnpm exec vitest run test/unit/template.test.ts test/unit/ai-draft.test.ts test/unit/evidence.test.ts`
  (83 / 26 / 46 passed). Demo: draft on `/demo/disputes/<id>` for each reason and an inquiry; read the letter.
- **Owner (API key):** one real Haiku and Sonnet draft per reason code; watch for `[draft] ... draft rejected`
  logs (the amount check is strict and may push drafts to the template).

### Free response letter tool (branch `t3/ultra-dec3-letter-tool`)
- d0b5492 `app/lib/letter-tool.ts` (pure, all 13 reasons → 8 letter kinds, chargeback/inquiry), 11c3b32 page
  `/tools/response-letter` (no form submit, editable letter, copy, print CSS, guide link, CTA),
  0380435 links from sitemap, landing/calculator/guides footers, guides index line (footer nav now wraps: affects all public pages).
- Test: `pnpm exec vitest run test/unit/letter-tool.test.ts test/unit/guides.test.ts` (55 passed after merge).
  Browser: switch reasons, `<script>` in store name shows as text, edit then change form → notice + "Start over",
  copy over http, print preview, `?reason=product-not-received&type=inquiry`, footers at 375px, dark mode.

### UI/routes/demo bug fixes + deadline unification (branches `t3/ultra-dec3-bugs-ui`, `t3/ultra-dec3-ui-merge`, head 6c57edb)
No cross-shop data leak found (every dispute read/write and the export are shop-scoped).
- ed5ab66 locked disputes (submitted/closed/past deadline/erased) refuse writes server side; `DETAIL_INTENTS` table in
  handlers.server.ts lists every intent (unknown → refused); in-process lock on `submit` and `save_shopify` stops a
  double-clicked Submit sending twice. Pack double-charge is handled by the DB claim (14f37b7) only.
- 3cfe378/db44132 demo test email: button hidden, server refuses (one test in `handlers-ui.test.ts`).
- 0721b3e settings: unknown intent no longer falls through to "save" and wipes settings; caps on email/policy length.
- 308a760 `isPlanKey` own-key check (`plan=constructor` broke the demo). b9f3046 simulated disputes capped at 25.
- fd82da9/a913ff0 tracking URLs linked only if http(s) (`safeHttpUrl`; stored `javascript:` was clickable).
- 8173627 relative times `suppressHydrationWarning`. 9d4b186 unknown dispute id → 404 (demo → redirect `/demo`).
- da5e7c9 setup guide "Import disputes" shows its result (no test). 24f2919 mock call log capped at 1000. 0750fad 20k field cap.
- 6c57edb `app/lib/disputes/deadline.ts` owns hours/days left, label, urgency, email wording, alert stage, `lockedReason`,
  dashboard counts. Fixed a real bug from combining branches: the 1-day alert fired up to 47h out. Stages from exact
  hours (7d/3d/1d, boundary inclusive); emails "due within 24 hours" / "due in N days".
- Test: `pnpm exec vitest run test/unit/{days-left,deadline,alerts,format,plan-keys,hydration-time,mock-admin-calls}.test.ts`;
  integration `handlers-ui`, `demo-guards`, `alerts`, `job-lock`, `sync-edge-cases` (edited, not run on the merged branch).
  Manual: `/demo/disputes/nope` → `/demo`; no test-email button on `/demo/settings`; submit twice fast → one send.
- Risks: a deadline exactly 72h out is labelled "3 days left" and gets the 3-day alert; "due in 3 days" banner now means
  <72h and excludes already-answered; Save/Generate draft not serialized (two quick clicks can make two draft versions).
- Not fixed (bigger change): demo is one shared store for all visitors (needs per-visitor demo store by cookie);
  sitemap/OG host from request if `SHOPIFY_APP_URL` unset; calculator label shows uncapped %.

### Evidence collection (branches `t3/ultra-dec3-evidence-collection`, `t3/ultra-dec3-evidence-merge`, head 62cbe21)
- dfa5b68 order query gains email, note, customAttributes, discountCodes, edited, cancelled*, financial status,
  gift cards; six optional queries in parallel (earlier orders with disputes, risk, customerJourneySummary,
  timeline events incl. staff comments, fulfillment scan events, returns); a failed one is listed in `snapshot.unavailable`.
  Scoring: delivered scan place/date, attempted delivery, digital-order checklist, earlier undisputed orders +
  account age, address-mismatch explanation, risk (fraud reasons only), returns, customer communication.
- Merchant notes: `Dispute.evidenceNotes` (migration `20261203142731_evidence_notes`), intent `save_notes`
  (refused when locked; rescoring is free), "Your notes for the bank" on the dispute page, letter section
  "Our records of contact with the customer:" (2000 cap, clipped only after all facts are dropped), AI prompt;
  erased by customers/redact; `/privacy` updated (df7856d).
- 7117a63/ad85545 merges: new evidence appears as numbered facts from pack values only. **Shopify risk rating and
  staff comments never reach the bank or the AI** (scoring only). History left out if any earlier order was disputed.
- 8d7ef50 (lead) oversized-field check now runs on the raw form (was dead after clipping); `handlers-ui` 11/11.
- Test: `pnpm exec vitest run test/unit/{template,ai-draft,evidence,normalize,deadline,fix-hints,timeline}.test.ts`
  (97/29/63/32/15/9/4 passed singly); integration `evidence-notes.test.ts` (4/4), `handlers-ui.test.ts` (11/11).
  Demo: #1041 delivered "in Portland, OR", staff comment = weak communication, still Fight; save a note → score up,
  redraft → note in letter. #1047 high risk, Accept (risk not in the letter). #1044 6 earlier good orders. #1046 edited order.
  Clear notes; >2000 chars refused; notes after submission refused.
- **Owner / dev store:** verify field names in a real store (optional queries degrade): `customer.orders` +
  `Order.disputes`, `risk.assessments`, `customerJourneySummary`, `Order.events` CommentEvent, `Fulfillment.events`,
  `estimatedDeliveryAt`/`inTransitAt`, `Return.createdAt/closedAt`. Check query cost (6 extra calls per pack).
- **Owner decision:** returns need the `read_returns` scope (merchants re-approve; 8 places to change). Until then
  returns are never read, in the demo too.

### Docs (branch `t3/ultra-dec3-docs`)
- af1271c README, 5980dae INSTALL "Updating" section, b155745 listing details (494/500), 2fc4dc6 GROWTH_PLAN §9,
  964e10b landing "How it works" steps. Test: `test/unit/listing.test.ts`, `test/unit/landing-jsonld.test.ts`; read them.

### Per-visitor demo stores (branch `t3/ultra-dec3-demo-isolation`)
- e3feb8e `sp_demo` cookie (128-bit, httpOnly, Lax, Path=/, 7 days, Secure over https) → own store
  `demo-<id>.storepilot.local`, own mock admin, own simulate count; reset only yours; idle >24h swept (only `isDemo`);
  cap 500 (LRU recycle), 120 new stores/min then 503; cookieless crawlers share one store; `ensureShop` refuses demo domains.
  New `app/lib/demo/visitor.ts`, rewritten `demo.server.ts`, all `demo*.tsx` routes.
- 808c3dd tests `test/unit/demo-visitor.test.ts`, `test/integration/demo-isolation.test.ts` (passed in its worktree).
- d2c11a3 listing script no longer resets the demo from a separate context; privacy page mentions the cookie.
- Test: those two + integration `demo.test.ts`, `demo-guards.test.ts`; then `pnpm walkthrough`, `pnpm screenshots:listing`.
  Manual: two browsers (normal + private) on `/demo`: plan change, settings, simulate, submit in A; B sees none;
  reset A, B unchanged; `Set-Cookie` only on first response; client-side navigation keeps the store; `/demo/settings`
  shows `storepilot-demo.myshopify.com`.
- Risks: in-memory state assumes one process per DB (two machines would sweep each other's stores); stores lost on
  restart; memory at 500 stores unmeasured; Secure flag behind Fly/Render proxy untested; shared dispute links land on inbox.
- Owner: confirm the privacy page wording about the cookie.

### Whole-branch review fixes (branch `t3/ultra-dec3-review`)
No merge breakage found (schema/migrations match, resetDb clears JobLock, mock answers new queries, shop scoping intact).
- 3f2e67e letter tool: empty fields no longer produce claims in the summary line (delivery, as described, no refund due...).
- 1fa5125 webhook without `initiated_at`: keep the earlier open date instead of freezing "now".
- 0a5734e "opened N days after delivery" uses the carrier scan date like the other facts.
- 0f202bc letters no longer say the policy is "linked from checkout".
- a7943f1 notes checklist text: notes go in on the next draft.
- 325b03c privacy page: notes sent to Anthropic, Resend named, checkout attributes/discount codes; `test/unit/privacy-copy.test.ts`.
- bab5e33 Resend idempotency keys include the recipient (fixed address within 24h would otherwise be "already sent").
- 361e02b alert to a rejected address (400/422) recorded and stopped, not retried hourly. INSTALL.md updated.
- a50f738 cookieless bot User-Agent can't write to the shared crawler demo store (403).
- Test: `pnpm exec vitest run test/unit/{letter-tool,template,evidence,privacy-copy}.test.ts`; integration
  `sync-edge-cases`, `job-lock`, `demo-isolation`. Manual: letter tool with empty fields per reason; redraft a product
  unacceptable dispute ("linked from checkout" gone); `curl -A bot -X POST -d plan=pro <host>/demo/billing` → 403.
- **Owner decision:** demo store creation has only a global 120/min limit, no per-IP; a script can crowd out real
  visitors and recycle their stores. Per-IP needs the right trusted proxy header for Fly/Render.
- Not fixed, low: Submit double-send guard is in-memory (two instances during a deploy could double-send; fix = DB
  claim like buildPack); notes save vs pack rebuild race; demo reset race across tabs (500); no-JS cookieless post seeds two stores.
- Owner: read one or two bank-facing letters after these wording changes.

## Waiting on the owner
- Real dev store: review modal, boolean-prop fix inside the admin, alert email links
  (`/admin/apps/<client id>/app/...` redirect), a real Resend send with a verified domain.
- Listing screenshots from the embedded app in a dev store (demo-based set is the fallback).
- Submit `/sitemap.xml` to Google Search Console.

## Development left (stopped by the owner; NOT merged into `t3/ultra-dec3`)
- Branch `t3/ultra-dec3-polish` (worktree `~/sp-wt-polish`): 2da708b calculator label shows the clamped fee;
  05d2eca stats never add up amounts in different currencies (both done, single tests not confirmed); last commit
  is WIP for shop time zone in letters/emails (template.ts, ai.server.ts, fixtures, DisputeView/SettingsView):
  unfinished, untested. Review, finish or drop before merging.
- Branch `t3/ultra-dec3-submit-claim` (worktree `~/sp-wt-submit-claim`): b292062 Submit / Save to Shopify claimed in
  the database instead of an in-memory Set (done, not confirmed by tests); last commit is WIP for the notes-vs-rebuild
  race (pack.server.ts + `test/integration/notes-rebuild-race.test.ts`): unfinished.
- After merging: `pnpm prisma generate` once on the merged schema (worktrees shared one client), and
  `pnpm prisma migrate deploy` before integration tests.
- Owner decisions listed above: `read_returns` scope; `shop/redact` after reinstall guard; late `app/uninstalled`;
  per-IP limit on demo store creation (trusted proxy header).
- Still known: letter/email dates in UTC; results/summary mix currencies (fixed only on the polish branch).

---

# Previous handoff: growth pass (branch `growth/2026-11-26`, draft PR #5)

Live work queue. Update after every step so the next agent can pick up.
Stopped 2026-11-26 ~19:54 EST at the hard stop. Everything below is committed and pushed.

## Done
- First-run setup guide on the home page (`app/components/SetupGuide.tsx`, `app/lib/onboarding.ts`),
  dismissible and restorable per shop (`Shop.setupDismissedAt`, migration `20261126190000_setup_guide`).
- "Lost without a response" stat + banner on the home page (`dashboardStats.unanswered*`); `dashboardStats.total`
  drives the empty state ("No disputes yet") with a link to the demo.
- Deadline alert emails for Growth/Pro (`app/lib/alerts/deadlines.server.ts`, `email.server.ts`,
  `app/routes/cron.deadlines.tsx`, migration `20261126191000_deadline_alerts`). Resend via env vars; docs in INSTALL.md.
- Monthly summary email, every plan (`app/lib/alerts/summary.server.ts`, `Shop.monthlySummary`/`summaryMonth`,
  migration `20261126193000_monthly_summary`), same hourly scheduler and `/cron/deadlines`.
- Settings "Emails" section: alert switch (paid), summary switch, recipient address, "email not configured" warning.
- App Store review request via App Bridge after the first won dispute (`useReviewRequest` in Inbox.tsx,
  `Shop.reviewRequestedAt`, migration `20261126192000_review_request`).
- Upgrade prompt on the dispute page when packs are used up (`outOfPacks` in detailLoader,
  `code: "plan_limit"` on ActionResult, Flash offers "See plans").
- Plans page banner with the store's own numbers (`plansRecord` in views.server.ts, `recordLine` in PlansView.tsx).
- Public landing page rewritten (problem, steps, pricing from PLANS, FAQ + FAQPage JSON-LD, install form, meta/OG tags, `/og.png`).
- Public guides `/guides`, `/guides/<slug>` (`app/lib/guides.ts`, Article JSON-LD), `/sitemap.xml`, `/robots.txt`.
- Fee calculator `/calculator` (`app/lib/calculator.ts`), linked from the landing page, in the sitemap and the walkthrough.
- Dispute page links to the matching guide (`guideForReason`), new guide `general-dispute`.
- Settings "Send a test email" (`intent: "test_email"` in settingsAction).
- Social image tags (og:image, twitter:card) on /guides, guide pages and /calculator (`app/lib/seo.ts`).
- Guide for inquiries (`/guides/inquiry`), linked from inquiry-type disputes: 8 guides total, all in the sitemap.
- App Store listing copy in `docs/APP_STORE_LISTING.md`, limits checked by `test/unit/listing.test.ts`.
- Demo fixture dispute 876 (#1019) is now an expired, unanswered loss, so the demo shows the hook.
- Bug fixes (both also on `main`): quotes in inline `<style>` broke hydration on /demo and /privacy
  (`test/unit/inline-styles.test.ts`); boolean props on `s-*` elements server-rendered as `="false"` and
  read as true by Polaris (`cond || undefined`, `test/unit/web-component-booleans.test.ts`).
- Walkthrough extended (lost stat, settings switches, landing, guide, sitemap, no page errors), row-count
  flake fixed; README/landing screenshots refreshed from a passing run.
- `docs/GROWTH_PLAN.md` with changelog.

## In progress
- (none)

## Up next (not started)
- Verify in a real dev store: review modal, boolean-prop fix inside the admin, alert email links
  (`/admin/apps/<client id>/app/...` redirect), and a real Resend send with a verified domain.
- Listing screenshots at 1600x900 from the embedded app, per docs/APP_STORE_LISTING.md.
- Submit `/sitemap.xml` to Google Search Console; more guides (one per remaining reason code).
- If the app ever runs more than one instance, put a lock around the hourly email run.

## Checks
`pnpm typecheck && pnpm test && pnpm test:integration && pnpm test:e2e`
Browser: `pnpm build && PORT=3457 pnpm start`, then `BASE_URL=http://127.0.0.1:3457 pnpm walkthrough`.
Last run (19:53): typecheck clean; unit 107, integration 57, e2e 12 pass; walkthrough 18/18.
