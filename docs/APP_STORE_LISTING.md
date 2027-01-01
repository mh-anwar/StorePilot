# Shopify App Store listing

Copy for the StorePilot listing in the Partner Dashboard, kept in the repo so it
changes with the product. Character counts are checked by
`test/unit/listing.test.ts` against the limits Shopify's listing form enforced
when this was written; re-check them in the form before submitting, since
Shopify adjusts the limits from time to time.

Rules this copy follows (from Shopify's listing requirements):
no pricing in the name, subtitle or introduction; no claims we can't back up
("guaranteed", "#1"); no other brands in the name; no superlatives without
proof; features describe what the app does, not what it is.

## App name

<!-- listing:name max=30 -->
StorePilot Chargeback Defense
<!-- /listing -->

## App card subtitle

<!-- listing:subtitle max=62 -->
Answer Shopify Payments chargebacks with evidence, fast
<!-- /listing -->

## App introduction

<!-- listing:introduction max=100 -->
Review evidence and edit drafted responses to Shopify Payments disputes before you submit.
<!-- /listing -->

## App details

<!-- listing:details max=500 -->
StorePilot brings available payment checks, tracking events, refunds, past orders and policies together for each dispute. It tells you whether the dispute is worth fighting and drafts a response written for that reason code. You add your own notes, edit anything and press submit.
<!-- /listing -->

## Feature list

<!-- listing:features max=80 each -->
- Evidence pack built from your Shopify data in one click
- Fight-or-accept recommendation with the reasons spelled out
- Review and edit a response drafted for the dispute reason
- Nothing goes to the bank until you review it and press submit
- Deadline alerts by email, and a dashboard of money recovered
<!-- /listing -->

## Search terms

<!-- listing:search max=20 each, 5 terms -->
- chargeback
- dispute
- chargeback response
- fraud
- shopify payments
<!-- /listing -->

## Categories

- Primary: Store management > Fraud
- Secondary: Finances > Payments (if offered in the form; otherwise Store management > Operations)

## Pricing (as entered in the listing's pricing section)

| Plan | Price | Bullets |
|---|---|---|
| Free | Free | 3 evidence packs a month · Fight-or-accept recommendation · Template drafts, plus one free draft written by Claude · Email when a dispute arrives and 1 day before its deadline |
| Growth | $29/month, 7-day trial | 30 evidence packs a month · Claude drafts your responses (template if Claude is unavailable) · Email when a dispute arrives and 7, 3 and 1 day before its deadline |
| Pro | $79/month, 7-day trial | Unlimited evidence packs · Claude drafts with a stronger model (template if Claude is unavailable) · Drafted the moment a dispute arrives · Email when a dispute arrives and 7, 3 and 1 day before its deadline |

Keep these in step with `app/lib/billing/plans.ts` (`test/unit/listing.test.ts` checks the prices,
the email bullet and the Claude bullet of each plan).

## Screenshots (1600 x 900, in this order)

1. Dispute inbox with the deadline banner and the stat row (`01-inbox.png`).
   Caption: "Every dispute, sorted by deadline, with what's at stake."
2. Dispute detail with the evidence checklist and recommendation (`02-dispute.png`, order #1044).
   Caption: "The evidence the bank looks for, already gathered."
3. An "accept" recommendation on a small, weak claim (`03-accept-recommendation.png`, order #1047:
   a $38 mug, card checks failed, under the $40 minimum).
   Caption: "Straight advice, including when not to fight."
4. The submit confirmation (`04-submit-confirm.png`, order #1044 with its seeded draft).
   Caption: "You approve every response before it's sent."
5. Settings with deadline alerts (`05-settings.png`).
   Caption: "Alerts before deadlines so nothing expires unanswered."

The shot list, captions and fixture choices live in `scripts/listing-shots.ts`;
`test/unit/listing-shots.test.ts` checks the captions match this list and that
the demo data shows what each caption claims.

**Best source: the embedded app (owner step).** Shopify reviewers compare the
screenshots with the installed app, so the listing set should ideally be taken
inside Shopify admin on a development store with test disputes, with the
browser window sized so the app frame is 1600 x 900 and the admin chrome
cropped off. That needs a signed-in dev store, so it can't be scripted here.

**Fallback: the demo, with one command.** The demo runs the same screens on a
seeded store. `?listing=1` on any `/demo` page hides the demo bar, and the
script captures each screen at exactly 1600 x 900 (1x) into
`docs/screenshots/listing/`:

```
pnpm build
RESEND_API_KEY=unused ALERTS_FROM_EMAIL=alerts@example.com PORT=3457 pnpm start &
BASE_URL=http://127.0.0.1:3457 pnpm screenshots:listing
```

The two email variables only make Settings show alerts as switched on (without
them it shows an "Emails aren't switched on" warning); no email is sent. Each
browser context gets its own freshly seeded demo store, and the script never
submits anything. `ONLY=settings`
captures one shot; `MOBILE=1` also writes phone-width shots (900 x 1600) to
`docs/screenshots/listing/mobile/` for the listing's optional mobile
screenshots (check the size the form asks for before uploading).

The README screenshots (`docs/screenshots/*.png`, 2720 x 1800, with the demo
bar) come from `pnpm walkthrough` and aren't meant for the listing.

## Demo store URL

`https://<your-app-host>/demo`: the full flow on a seeded store, no install needed.

## Support and privacy

- Privacy policy URL: `https://<your-app-host>/privacy`
- Support email: set in the Partner Dashboard; answer within one business day
  (response time is shown on the listing and affects ranking).
- FAQ for the listing: reuse the questions on the landing page (`app/routes/_index/route.tsx`).

## Review checklist before submitting

Follow the [App Store requirements](https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements).
Use a regular app listing. Specify English and Shopify Payments availability,
confirm the unique name and matching dashboard name, and leave the Online Store
sales channel optional. Keep pricing in the pricing section alone.

- [ ] Record an English walkthrough of installation, review, submission on invented data,
      settings and billing. Include reviewer steps, working test access if required,
      a monitored support address and an emergency developer contact.
- [ ] Verify email delivery and AI availability before listing these features.
      Check all screenshots for pricing, testimonials and unsupported claims.
- [ ] Check protected data approval, HTTPS, enforced outbound IP allowlist and all
      webhook subscriptions. Verify token renewal and reopening inside Shopify admin.

- [ ] Install from the listing on a fresh development store: the setup guide shows,
      disputes import, Settings opens. No full-page redirects outside the admin.
- [ ] Billing: subscribing to Growth and Pro from Plans works in test mode, and
      cancelling drops back to Free.
- [ ] Uninstall and reinstall: data is cleared on `shop/redact`, the app works again.
- [ ] All three privacy webhooks answer 200 with a valid HMAC and 401 without.
- [ ] Screenshots show the app's screens only: from the embedded app, or from
      `pnpm screenshots:listing` (no demo bar). Each is 1600 x 900.
- [ ] `BILLING_TEST_MODE=false` on the production server.
