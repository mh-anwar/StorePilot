# Growth plan: getting StorePilot installed

_Written 2026-11-26 alongside the growth pass on branch `growth/2026-11-26`._

The goal is installs that turn into paying merchants. StorePilot has a narrow,
painful job (answering Shopify Payments chargebacks) and an easy pitch against
the incumbents ("keep 100% of what you win"). Most of the work below is getting
that pitch in front of merchants at the moment a dispute lands.

## 1. Who we're after

- Shopify Payments stores doing roughly $20k-$2M a year, a handful of disputes a
  month, nobody whose job is chargebacks.
- Trigger moment: the merchant gets the "You have a new chargeback" email from
  Shopify and searches the App Store or Google for what to do.
- Main alternatives they'll compare: doing nothing (auto-lose), doing it by hand
  in the admin, and percentage-fee services (20-25% of recoveries).

## 2. Shopify App Store (the main channel)

Most installs for a Shopify app come from App Store search. What moves ranking:
keyword match in the name/subtitle/introduction, install velocity, reviews
(count and recency), and support response time.

Done in this pass:
- Listing copy in [`APP_STORE_LISTING.md`](APP_STORE_LISTING.md), checked against
  Shopify's field limits by a unit test so it can't silently go over.
- Name carries the main keyword: "StorePilot Chargeback Defense".
- Review request through App Bridge after the first won dispute (the moment the
  app has visibly paid for itself).

Next:
1. **Submit for review** with the checklist at the bottom of the listing doc. Use
   the demo store URL in the submission so reviewers can see the flow without
   seeding disputes.
2. **Keyword set**: "chargeback", "dispute", "chargeback response", "fraud",
   "shopify payments". Re-check monthly with the App Store search box's
   autocomplete; swap the weakest term for whatever merchants actually type.
3. **Built for Shopify badge**: the app already uses App Bridge, Polaris web
   components, token-exchange auth and GraphQL only. Remaining work is the
   performance bar (LCP/CLS/INP in the admin) and the install count threshold.
   Track it from day one; the badge lifts ranking and click-through.
4. **First 10 reviews**: personally onboard the first stores (see section 4) and
   ask once they've won a dispute. Never offer anything for a review (against
   Shopify's rules).
5. **Screenshots**: re-export at 1600x900 from the embedded app, with captions
   that state outcomes ("Every dispute, sorted by deadline").
6. **Localized listing** later (French, German, Spanish) once English converts;
   the App Store shows localized listings in those markets.

## 3. Search outside the App Store (SEO)

Merchants google "shopify chargeback what to do" before they ever open the App
Store. The landing page (`/`) now has real copy, a meta description and Open
Graph tags. Next:

- Done: 16 guides at `/guides` (every reason code, plus inquiries, deadlines and
  prevention), `/sitemap.xml` and `/robots.txt`. Next, submit the sitemap in Google
  Search Console. Original idea:
  one page per reason code: "How to respond to a 'product not received'
  chargeback on Shopify", "...'fraudulent'...", and so on (10 reason codes). The
  checklist logic in `app/lib/disputes/evidence.ts` is the content; each page ends
  with "StorePilot builds this pack for you" and a link to the demo.
- Done: a free tool at `/tools/response-letter` (pick a reason, get an editable
  letter and the evidence checklist), linked from the landing page, guides and
  calculator. Next: watch which reasons people pick and write more for those.
- A comparison page: StorePilot vs percentage-fee services, with a simple
  calculator ("you win $3,000 a year in disputes: they keep $750, we cost $348").

## 4. Merchant communities (first 50 installs)

- Shopify Community forums, "Payments, Shipping & Fulfillment" board: answer
  chargeback threads properly (the answer is the checklist), mention the app only
  where it fits. Same on r/shopify and r/ecommerce.
- Facebook groups for Shopify store owners; short posts with the free checklist,
  not an ad.
- Offer the first 20 stores a hands-on onboarding call: install with them, check
  their policies and support email (the setup guide's steps), and stay in touch
  until their first dispute is answered. These are the first reviews and the
  source of product feedback.

## 5. Partners

- **Shopify Partners / agencies**: agencies get asked "a customer filed a
  chargeback, what now?" Give them a partner page and a referral link; consider
  the Shopify affiliate/referral setup in the Partner Dashboard.
- **Adjacent apps**: fraud-screening apps, shipping/tracking apps and help desks
  see the same merchants right before a dispute. Cross-listing ("works well
  with") and co-written guides are cheap.
- **Shopify Payments support**: not a channel we control, but a clear,
  accurate guide makes it likelier to be linked from community answers.

## 6. Product hooks already in the app

- **Setup guide** on first open so the first dispute gets a strong response.
- **"Lost without a response"**: after the install-time sync, the home page shows
  how much past disputes cost when nobody answered. This is the upgrade argument
  in the merchant's own numbers, and it's in the demo now too.
- **Deadline alert emails** (Growth and Pro): keeps the app useful between visits,
  which is what keeps it installed.
- **Demo without install** (`/demo`), linked from the landing page and the listing.

Ideas for later, in order of expected effect:
1. Done: monthly summary email. Next: make the subject line test-able (A/B) and track opens.
2. An upgrade prompt when a Free store runs out of packs on a dispute worth more
   than the plan price.
3. Win-rate benchmarks by reason code across all stores (anonymized), shown on the
   dispute page: "Stores win 61% of 'not received' disputes with tracking".
4. Shopify Flow trigger "Dispute needs a response" so stores can route it to Slack
   or a help desk.

## 7. Metrics

Track weekly, in this order:

Read the numbers from `GET /ops/funnel` with `Authorization: Bearer $CRON_SECRET` (`app` key: weekly install cohorts and totals; `?format=csv` for the cohort table).

| Metric | Why | Source |
|---|---|---|
| Listing views → installs | Is the listing converting? | Partner Dashboard listing analytics |
| Installs → setup guide completed | Is onboarding working? | `Shop.lastSyncedAt`, `supportEmail`, policies |
| Stores with ≥1 dispute answered within 30 days | Activation | `Activity` kind `submitted` |
| Free → paid conversion, trial → paid | Revenue | Billing webhooks (`app_subscriptions/update`) |
| Uninstalls within 7 days, with reason | Churn signal | `app/uninstalled` + Partner Dashboard reasons |
| Money recovered across all stores | The headline number for marketing | `Dispute` WON amounts |
| Reviews: count, average, last 30 days | Ranking | App Store |

Targets for the first 90 days after the listing goes live: 30% of installs finish
the setup guide, 50% of stores that receive a dispute answer it, 10% of installs
on a paid plan, 10+ reviews averaging 4.5 or higher.

## 8. Changelog of this growth pass (2026-11-26)

- **First-run setup guide** on the home page: import disputes, support email,
  policies, plan. Hides itself when the required steps are done; can be dismissed
  and brought back.
- **"Lost without a response"** stat and banner: money lost to disputes that
  expired unanswered. The demo's lost dispute is now one of those.
- **Empty state** for stores with no disputes yet, with a link to a sample dispute.
- **Deadline alert emails** for Growth and Pro: on arrival and at 7, 3 and 1 days
  left, one digest per store, never twice per stage, retried on failure. Resend
  as the provider; settings switch and address; `/cron/deadlines` for outside
  schedulers. Fixes the Growth plan advertising "deadline alerts" that Free also had.
- **App Store review request** via App Bridge after the first won dispute, at most
  every 90 days.
- **Landing page** rewritten: problem, four-step flow with a screenshot, pricing
  from the plan definitions, FAQ, install form, meta and Open Graph tags.
- **App Store listing copy** in the repo, with a test that keeps it inside the
  field limits and in step with plan prices.
- **Upgrade prompt** on the dispute page when the month's packs are used up, with
  the dispute's amount and a link to Plans; the failed build offers the same link.
- **Chargeback guides** at `/guides` (seven reason groups incl. general/customer initiated, plus inquiries), `/sitemap.xml` and
  `/robots.txt`, linked from the landing page.
- **Fixed** hydration failures on every `/demo` and `/privacy` page load (quotes in
  inline `<style>` blocks), present on `main` too.
- **Monthly summary email** (every plan): last month's disputes, responses, wins,
  money recovered and anything still open; for Free stores, what unanswered
  disputes cost and how alerts would help. Once per month, quiet months skipped.
- **Fixed** Polaris buttons and checkboxes server-rendering as `loading="false"` /
  `disabled="false"` / `checked="false"` (which Polaris reads as true). Hidden on
  the demo by the hydration failure above; the embedded app was likely affected.
  A unit test keeps boolean props on `s-*` elements as `cond || undefined`.
- README and landing screenshots refreshed from a passing `pnpm walkthrough`.
- **Plans page** shows the store's own numbers above the prices: money at stake,
  money lost to unanswered disputes, and money won back.
- **Structured data**: FAQPage JSON-LD on the landing page and Article JSON-LD on each guide, so
  search results can show the questions directly.
- **Fee calculator** at `/calculator`: a year of percentage-fee service costs vs
  the StorePilot plan that fits the store's volume, recomputed as you type;
  linked from the landing page and in the sitemap.
- **Dispute page links to its guide** ("How these disputes are judged") next to
  the evidence checklist.
- **"Send a test email"** in Settings, so merchants can confirm alerts reach them.
- **Social previews** on the guides and calculator: absolute `og:image` and a
  large Twitter card (`app/lib/seo.ts`), so shared links show an image.

## 9. Changelog of the product pass (2026-12-03, branch `t3/ultra-dec3`)

Mostly making the app better at its one job, which is what keeps it installed and
earns reviews. Not yet tested end to end; see HANDOFF.md.

- **Guides for every reason code**: 16 in all, including inquiries, deadlines and
  preventing chargebacks. Each says which Shopify evidence field each item goes in.
- **Free letter generator** at `/tools/response-letter`: pick a reason, fill in the
  order, get an editable letter and checklist. Runs in the browser; in the sitemap.
- **Inbox filters and search** (Needs response, Submitted, Won, Lost, All; order
  number, customer name or email), kept in the URL.
- **CSV export** of disputes for bookkeeping, without customer details.
- **Deadline states**: "Due today, 5 h left", banners for due within 24 hours and
  past deadline, and one module behind the labels, alerts and locking.
- **Evidence completeness bar** with a "How to fix" hint per weak item and a
  free "Refresh evidence".
- **Richer evidence**: carrier scan events, earlier orders and account age, the
  order timeline, digital orders, and Shopify's risk rating (scoring only, never
  sent to the bank). Returns are ready but need the `read_returns` scope.
- **Notes for the bank**: the merchant's own records of contact with the customer,
  rescored for free and added to the letter.
- **New letter structure**: summary, numbered facts from the pack, request. Claims
  the pack can't back up go to a "Before you submit" list instead.
- **AI drafts hardened**: a prompt per reason, the pack passed as escaped data,
  drafts with amounts not in the pack or placeholders fall back to the template.
- **Copy letter** button and a **timeline** of Shopify dates and app activity.
- **Results by month and by reason** under the inbox.
- **Email run lock**: a database lease (`JobLock`) so only one run sends at a time;
  `/cron/deadlines` answers `{"skipped":"locked"}` when one is going. Every email
  has a Resend idempotency key.
- **Demo protections**: no test emails from the demo, simulated disputes capped at
  25, unknown dispute ids go back to the inbox.
- **Fixes**: locked disputes refuse changes server side and a double-clicked
  Submit sends once; unknown settings actions no longer wipe settings; tracking
  links only for http(s) URLs; late webhooks can't reopen decided disputes;
  throttled Admin API calls are retried; uninstall resets the plan to Free.
- **Listing screenshots** from the demo with `pnpm screenshots:listing`
  (`/demo?listing=1` hides the demo bar).
