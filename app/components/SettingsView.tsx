import { useEffect, useState } from "react";
import { useBlocker, useFetcher } from "react-router";
import type { SettingsActionResult } from "../lib/handlers.server";
import { Flash } from "./Flash";
import { formatDate } from "./format";
import { useAuthedDownload } from "./useAuthedDownload";

export interface SettingsData {
  shop: {
    domain: string;
    name: string | null;
    supportEmail: string;
    refundPolicy: string;
    shippingPolicy: string;
    autoDraft: boolean;
    minFightAmount: number;
    deadlineAlerts: boolean;
    monthlySummary: boolean;
    alertEmail: string;
    ownerEmail: string;
    currencyCode: string;
    lastSyncedAt: string | null;
  };
  plan: string;
  /** Growth and Pro: arrival + 7/3/1-day reminders. Free: arrival + last day. */
  planAllReminders: boolean;
  emailConfigured: boolean;
  aiConfigured: boolean;
  /** Free plan's one Claude draft: whether the next draft would use it, and whether it was used. */
  aiTrial: { available: boolean; used: boolean };
  privacy: Array<{ id: string; topic: string; status: string; createdAt: string; hasExport: boolean }>;
  /** How long a customer data export stays downloadable. */
  privacyExportDays: number;
  isDemo: boolean;
}

/** What happened to a privacy request, for rows with nothing to download. */
function privacyStatus(r: SettingsData["privacy"][number], days: number): { tone: "success" | "info" | "neutral"; label: string } {
  if (r.status === "received") return { tone: "info", label: "Processing" };
  if (r.status === "expired") return { tone: "neutral", label: `Export removed after ${days} days` };
  if (r.status === "skipped") return { tone: "neutral", label: "Nothing to erase" };
  return { tone: "success", label: "Done" };
}

/** Who writes this store's drafts, in the merchant's terms (never the server's configuration). */
export function draftingLine(d: Pick<SettingsData, "plan" | "aiConfigured" | "aiTrial">): string {
  if (d.plan !== "free") {
    return d.aiConfigured
      ? "Claude drafts your responses. If Claude is unavailable, StorePilot uses its template instead."
      : "Claude drafting is temporarily unavailable, so new drafts use StorePilot's template for now.";
  }
  if (d.aiTrial.available) return "Free plan: drafts use StorePilot's template, and your next draft is your one free draft written by Claude.";
  if (d.aiTrial.used) return "Free plan: drafts use StorePilot's template. You've used your one free draft written by Claude.";
  return "Free plan: drafts use StorePilot's template.";
}

const TOPIC_LABEL: Record<string, string> = {
  "customers/data_request": "Customer data request",
  "customers/redact": "Customer erasure",
  "shop/redact": "Shop erasure",
};

function formFrom(shop: SettingsData["shop"]) {
  return {
    supportEmail: shop.supportEmail,
    refundPolicy: shop.refundPolicy,
    shippingPolicy: shop.shippingPolicy,
    minFightAmount: String(shop.minFightAmount),
    autoDraft: shop.autoDraft,
    deadlineAlerts: shop.deadlineAlerts,
    monthlySummary: shop.monthlySummary,
    alertEmail: shop.alertEmail,
  };
}

/** The page remounts after a save (keyed on the saved settings); a keyed fetcher keeps its result across that. */
const SETTINGS_FETCHER = "settings-form";

export function SettingsView({ data, base }: { data: SettingsData; base: string }) {
  const fetcher = useFetcher<SettingsActionResult>({ key: SETTINGS_FETCHER });
  const exportDownload = useAuthedDownload();
  const [form, setForm] = useState(() => formFrom(data.shop));
  const [confirmReload, setConfirmReload] = useState(false);
  // "Reload from my store" answers with the published policies: put them in the form,
  // leaving every other unsaved edit alone (adjust-state-on-new-data, not an effect).
  const [seenResult, setSeenResult] = useState(fetcher.data);
  if (fetcher.data !== seenResult) {
    setSeenResult(fetcher.data);
    if (fetcher.data && "policies" in fetcher.data) {
      const { refundPolicy, shippingPolicy } = fetcher.data.policies;
      setForm((f) => ({ ...f, refundPolicy, shippingPolicy }));
    }
  }
  const busy = fetcher.state !== "idle";
  const set = (key: keyof typeof form) => (e: Event) => {
    const value = (e.currentTarget as HTMLInputElement).value;
    setForm((f) => ({ ...f, [key]: value }));
  };
  const saving = busy && fetcher.formData?.get("intent") === "save";
  const dirty = !saving && JSON.stringify(form) !== JSON.stringify(formFrom(data.shop));
  const leave = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const reloadPolicies = () => {
    setConfirmReload(false);
    fetcher.submit({ intent: "reload_policies" }, { method: "post" });
  };

  return (
    <s-page heading="Settings">
      <s-link slot="breadcrumb-actions" href={base}>
        Disputes
      </s-link>
      <s-button
        slot="primary-action"
        variant="primary"
        loading={(busy && fetcher.formData?.get("intent") === "save") || undefined}
        onClick={() =>
          fetcher.submit(
            {
              intent: "save",
              ...form,
              autoDraft: form.autoDraft ? "true" : "false",
              deadlineAlerts: form.deadlineAlerts ? "true" : "false",
              monthlySummary: form.monthlySummary ? "true" : "false",
            },
            { method: "post" },
          )
        }
      >
        Save
      </s-button>
      <s-stack gap="base">
        {leave.state === "blocked" ? (
          <s-banner tone="warning" heading="You have unsaved changes">
            <s-stack gap="small-200">
              <s-paragraph>Leave this page and lose them, or stay and press Save.</s-paragraph>
              <s-stack direction="inline" gap="small-200">
                <s-button onClick={() => leave.reset?.()}>Stay on this page</s-button>
                <s-button tone="critical" onClick={() => leave.proceed?.()}>
                  Leave without saving
                </s-button>
              </s-stack>
            </s-stack>
          </s-banner>
        ) : null}
        <Flash result={fetcher.data} />

        <s-section heading="Policies quoted in responses">
          <s-stack gap="base">
            <s-paragraph color="subdued">
              Loaded from your store&apos;s published policies. Edit them here if the bank should see a shorter or more
              specific version. Your store itself doesn&apos;t change.
            </s-paragraph>
            <s-text-area
              label="Refund policy"
              details="Quoted in responses to 'not as described', 'credit not processed' and subscription disputes. Evidence packs built after you save use this text; press Refresh evidence on an open dispute to use it there."
              rows={5}
              value={form.refundPolicy}
              onInput={set("refundPolicy")}
            />
            <s-text-area
              label="Shipping policy"
              details="Quoted in responses to 'item not received' disputes, where the bank checks what you promised about delivery."
              rows={5}
              value={form.shippingPolicy}
              onInput={set("shippingPolicy")}
            />
            {confirmReload ? (
              <s-banner tone="warning" heading="Replace these policies with your store's?">
                <s-stack gap="small-200">
                  <s-paragraph>
                    The refund and shipping policy text above is replaced with what your store publishes, so any
                    wording you changed here is lost. Your other changes stay, and nothing is saved until you press
                    Save.
                  </s-paragraph>
                  <s-stack direction="inline" gap="small-200">
                    <s-button onClick={reloadPolicies}>Replace with my store&apos;s policies</s-button>
                    <s-button variant="tertiary" onClick={() => setConfirmReload(false)}>
                      Cancel
                    </s-button>
                  </s-stack>
                </s-stack>
              </s-banner>
            ) : (
              <s-button
                variant="tertiary"
                loading={(busy && fetcher.formData?.get("intent") === "reload_policies") || undefined}
                onClick={() =>
                  form.refundPolicy.trim() || form.shippingPolicy.trim() ? setConfirmReload(true) : reloadPolicies()
                }
              >
                Reload from my store
              </s-button>
            )}
          </s-stack>
        </s-section>

        <s-section heading="Responses">
          <s-stack gap="base">
            <s-email-field
              label="Support email"
              details="Shown in responses as the address the customer could have used to reach you. Banks look for proof the customer could have asked you first."
              value={form.supportEmail}
              onInput={set("supportEmail")}
            />
            <s-number-field
              label={`Don't recommend fighting disputes under (${data.shop.currencyCode})`}
              details="Below this amount StorePilot recommends accepting unless the evidence is very strong. It only changes the recommendation: you can still fight any dispute."
              min={0}
              value={form.minFightAmount}
              onInput={set("minFightAmount")}
            />
            {data.plan === "pro" ? (
              <s-checkbox
                label="Draft a response as soon as a dispute arrives"
                details="StorePilot builds the evidence pack and writes a draft when Shopify reports a new dispute. Nothing is sent to the bank until you press Submit."
                checked={(form.autoDraft) || undefined}
                onChange={(e) => {
                  const checked = e.currentTarget.checked;
                  setForm((f) => ({ ...f, autoDraft: checked }));
                }}
              />
            ) : (
              // The stored switch defaults to on but does nothing below Pro; a checked,
              // greyed-out box read as "this is on". Say what the plan does instead.
              <s-paragraph color="subdued">
                On your plan, StorePilot builds the evidence pack and drafts a response when you press Prepare
                response on a dispute. Drafting as soon as a dispute arrives is on Pro.{" "}
                <s-link href={`${base}/billing`}>Compare plans</s-link>
              </s-paragraph>
            )}
            <s-text color="subdued">{draftingLine(data)}</s-text>
          </s-stack>
        </s-section>

        <s-section heading="Emails">
          <s-stack gap="base">
            <s-paragraph color="subdued">
              Deadline alerts, so nothing expires unanswered. Free: an email when a new dispute arrives and one on
              its last day. Growth and Pro: the same, plus reminders 7 and 3 days before the deadline. Disputes
              you&apos;ve accepted or already submitted are left out.
            </s-paragraph>
            <s-paragraph color="subdued">
              When the bank decides a dispute, you also get an email saying whether you won or lost, on every plan.
              Turning both switches below off stops these too.
            </s-paragraph>
            {!data.emailConfigured ? (
              <s-banner tone="warning">
                Emails are temporarily unavailable, so none are being sent right now. The deadline banner on the
                Disputes page still works.
              </s-banner>
            ) : null}
            {!data.planAllReminders ? (
              <s-banner tone="info">
                Your Free plan emails you when a dispute arrives and on its last day. Growth adds reminders 7 and 3
                days before, and drafts written by Claude. <s-link href={`${base}/billing`}>Compare plans</s-link>
              </s-banner>
            ) : null}
            <s-checkbox
              label="Email me about dispute deadlines"
              details={
                data.planAllReminders
                  ? "One email when a dispute arrives, then reminders 7, 3 and 1 day before its deadline."
                  : "One email when a dispute arrives, then one more when 1 day is left."
              }
              checked={(form.deadlineAlerts) || undefined}
              onChange={(e) => {
                const checked = e.currentTarget.checked;
                setForm((f) => ({ ...f, deadlineAlerts: checked }));
              }}
            />
            <s-checkbox
              label="Monthly summary: disputes, responses and money recovered last month"
              details="Sent early each month when last month had any dispute activity."
              checked={(form.monthlySummary) || undefined}
              onChange={(e) => {
                const checked = e.currentTarget.checked;
                setForm((f) => ({ ...f, monthlySummary: checked }));
              }}
            />
            <s-email-field
              label="Send emails to"
              placeholder={data.shop.ownerEmail || "you@example.com"}
              details={
                data.shop.ownerEmail
                  ? `Leave empty to use your store's email (${data.shop.ownerEmail}).`
                  : "Your store has no email on file, so add one here to get these emails."
              }
              value={form.alertEmail}
              onInput={set("alertEmail")}
            />
            {data.emailConfigured && !data.isDemo ? (
              <s-stack direction="inline">
                <s-button
                  variant="tertiary"
                  loading={(busy && fetcher.formData?.get("intent") === "test_email") || undefined}
                  onClick={() => fetcher.submit({ intent: "test_email", alertEmail: form.alertEmail }, { method: "post" })}
                >
                  Send a test email
                </s-button>
              </s-stack>
            ) : null}
          </s-stack>
        </s-section>

        <s-section heading="Privacy requests">
          {data.privacy.length === 0 ? (
            <s-paragraph color="subdued">
              No customer data or erasure requests yet. When Shopify forwards one, it is handled automatically and
              listed here.
            </s-paragraph>
          ) : (
            <s-stack gap="small-200">
              <s-paragraph color="subdued">
                {`A customer data export stays here for ${data.privacyExportDays} days, the time you have to send it to the customer. Download it before then.`}
              </s-paragraph>
              {exportDownload.error ? (
                <s-banner tone="critical" heading="The export didn't download">
                  {exportDownload.error}
                </s-banner>
              ) : null}
              {data.privacy.map((r) => {
                const href = `${base}/settings/export/${r.id}`;
                const status = privacyStatus(r, data.privacyExportDays);
                return (
                  <s-stack key={r.id} direction="inline" justifyContent="space-between" alignItems="center">
                    <s-text>{`${TOPIC_LABEL[r.topic] ?? r.topic} · ${formatDate(r.createdAt)}`}</s-text>
                    {r.hasExport ? (
                      <s-button
                        variant="tertiary"
                        icon="download"
                        loading={(exportDownload.busy === href) || undefined}
                        onClick={() => void exportDownload.download(href, `storepilot-data-request-${r.id}.json`)}
                      >
                        Download export
                      </s-button>
                    ) : (
                      <s-badge tone={status.tone}>{status.label}</s-badge>
                    )}
                  </s-stack>
                );
              })}
            </s-stack>
          )}
        </s-section>

        <s-section heading="Store">
          <s-stack gap="small-200">
            <s-text>{`${data.shop.name ?? data.shop.domain} (${data.shop.domain})`}</s-text>
            <s-text color="subdued">
              {data.shop.lastSyncedAt ? `Last synced ${formatDate(data.shop.lastSyncedAt)}` : "Not synced yet"}
            </s-text>
            <s-link href="/privacy" target="_blank">
              Privacy policy
            </s-link>
          </s-stack>
        </s-section>
      </s-stack>
    </s-page>
  );
}
