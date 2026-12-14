import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { useLoaderData } from "react-router";
import { useId, useMemo, useRef, useState } from "react";
import { demoLinkFor } from "../../lib/demo/links";
import { guideBySlug, guideForReason } from "../../lib/guides";
import {
  fieldsFor,
  generateLetter,
  LETTER_DEFAULTS,
  LETTER_REASONS,
  parseReason,
  reasonOption,
  type FieldSpec,
  type LetterInput,
} from "../../lib/letter-tool";
import { breadcrumbData, jsonLd, pageMeta, publicOrigin } from "../../lib/seo";
import { PublicPage, useInstallHref, usePublicSite } from "../_index/site-nav";
import styles from "../_index/styles.module.css";
import tool from "./letter.module.css";

const TITLE = "Free chargeback response letter generator for Shopify | StorePilot";
const DESCRIPTION =
  "Pick the dispute reason, fill in the order details, and get a rebuttal letter and an evidence checklist. Free, and it runs in your browser.";

export const loader = ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  return {
    origin: publicOrigin(request),
    reason: parseReason(url.searchParams.get("reason")) ?? LETTER_DEFAULTS.reason,
    inquiry: url.searchParams.get("type") === "inquiry",
  };
};

export const meta: MetaFunction<typeof loader> = ({ data }) =>
  pageMeta({ title: TITLE, description: DESCRIPTION, path: PATH, origin: data?.origin });

const PATH = "/tools/response-letter";

// Static structured data only: nothing the visitor types goes in here.
function letterJsonLd(origin: string): string {
  return jsonLd([
    {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: "Chargeback response letter generator",
      applicationCategory: "BusinessApplication",
      operatingSystem: "Any",
      description: DESCRIPTION,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    },
    breadcrumbData(origin, [{ name: "Letter generator", path: PATH }]),
  ]);
}

const SECTIONS: Array<{ key: FieldSpec["section"]; title: string }> = [
  { key: "order", title: "The order" },
  { key: "shipping", title: "Shipping and delivery" },
  { key: "payment", title: "Payment checks and customer" },
  { key: "details", title: "Policies, refunds and messages" },
];

function Field({ spec, value, onChange }: { spec: FieldSpec; value: string; onChange: (v: string) => void }) {
  const id = useId();
  const hintId = `${id}-hint`;
  const common = {
    id,
    value,
    "aria-describedby": spec.hint ? hintId : undefined,
    onChange: (e: { currentTarget: { value: string } }) => onChange(e.currentTarget.value),
  };
  let control;
  if (spec.type === "select") {
    control = (
      <select className={styles.input} {...common}>
        {(spec.options ?? []).map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  } else if (spec.type === "textarea") {
    control = <textarea className={`${styles.input} ${tool.textarea}`} rows={3} maxLength={1500} placeholder={spec.placeholder} {...common} />;
  } else {
    control = (
      <input
        className={styles.input}
        type={spec.type}
        inputMode={spec.type === "number" ? "decimal" : undefined}
        min={spec.type === "number" ? 0 : undefined}
        step={spec.key === "priorOrders" ? 1 : spec.type === "number" ? "any" : undefined}
        maxLength={spec.type === "text" || spec.type === "email" ? 200 : undefined}
        placeholder={spec.placeholder}
        autoComplete="off"
        {...common}
      />
    );
  }
  return (
    <div className={`${tool.field} ${spec.type === "textarea" ? tool.wide : ""}`}>
      <label className={styles.label} htmlFor={id}>
        {spec.label}
      </label>
      {control}
      {spec.hint ? (
        <p id={hintId} className={tool.hint}>
          {spec.hint}
        </p>
      ) : null}
    </div>
  );
}

async function copyText(text: string, fallback: HTMLTextAreaElement | null): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the selection-based copy below.
  }
  if (!fallback) return false;
  fallback.focus();
  fallback.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  }
}

export default function ResponseLetterTool() {
  const initial = useLoaderData<typeof loader>();
  const [input, setInput] = useState<LetterInput>({ ...LETTER_DEFAULTS, reason: initial.reason, inquiry: initial.inquiry });
  const [edited, setEdited] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const letterRef = useRef<HTMLTextAreaElement>(null);
  const reasonId = useId();
  const typeId = useId();
  const { origin } = initial;
  const { demo } = usePublicSite();
  const installHref = useInstallHref("tool");

  const result = useMemo(() => generateLetter(input), [input]);
  const fields = fieldsFor(result.kind);
  const text = edited ?? result.letter;
  const guide = input.inquiry ? guideBySlug("inquiry") : guideForReason(input.reason);
  const option = reasonOption(input.reason);

  const set = <K extends keyof LetterInput>(key: K, value: LetterInput[K]) => {
    setInput((prev) => ({ ...prev, [key]: value }));
    setStatus("");
  };

  return (
    <PublicPage
      path={PATH}
      chromeClassName={tool.noPrint}
      before={<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: letterJsonLd(origin) }} />}
    >

      <section className={`${styles.hero} ${tool.noPrint}`}>
        <p className={styles.eyebrow}>Free chargeback letter generator</p>
        <h1 className={styles.name}>Write your chargeback response letter</h1>
        <p className={styles.pitch}>
          Pick the dispute reason, fill in what you know about the order, and get a letter you can edit and a list of
          evidence to attach. It runs in your browser: nothing you type is sent to us or saved.
        </p>
      </section>

      <section className={`${styles.band} ${tool.noPrint}`} aria-labelledby="form-title">
        <div>
          <h2 id="form-title" className={styles.h2}>
            Your dispute
          </h2>
          <fieldset className={tool.fieldset}>
            <legend className={tool.legend}>The dispute</legend>
            <div className={tool.fields}>
              <div className={tool.field}>
                <label className={styles.label} htmlFor={reasonId}>
                  Dispute reason
                </label>
                <select
                  id={reasonId}
                  className={styles.input}
                  value={input.reason}
                  onChange={(e) => set("reason", parseReason(e.currentTarget.value) ?? LETTER_DEFAULTS.reason)}
                >
                  <optgroup label="Common">
                    {LETTER_REASONS.filter((r) => r.common).map((r) => (
                      <option key={r.reason} value={r.reason}>
                        {r.label}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Less common">
                    {LETTER_REASONS.filter((r) => !r.common).map((r) => (
                      <option key={r.reason} value={r.reason}>
                        {r.label}
                      </option>
                    ))}
                  </optgroup>
                </select>
                <p className={tool.hint}>As shown on the dispute in Shopify.</p>
              </div>
              <div className={tool.field}>
                <label className={styles.label} htmlFor={typeId}>
                  Type
                </label>
                <select
                  id={typeId}
                  className={styles.input}
                  value={input.inquiry ? "inquiry" : "chargeback"}
                  onChange={(e) => set("inquiry", e.currentTarget.value === "inquiry")}
                >
                  <option value="chargeback">Chargeback</option>
                  <option value="inquiry">Inquiry (no money taken yet)</option>
                </select>
              </div>
            </div>
          </fieldset>

          {SECTIONS.map((section) => {
            const list = fields.filter((f) => f.section === section.key);
            if (!list.length) return null;
            return (
              <fieldset key={section.key} className={tool.fieldset}>
                <legend className={tool.legend}>{section.title}</legend>
                <div className={tool.fields}>
                  {list.map((spec) => (
                    <Field key={spec.key} spec={spec} value={input[spec.key]} onChange={(v) => set(spec.key, v as never)} />
                  ))}
                </div>
              </fieldset>
            );
          })}
          <p className={tool.hint}>Leave out anything you don&apos;t have. The letter only mentions what you fill in.</p>
        </div>
      </section>

      <section className={styles.section} aria-labelledby="letter-title">
        <div className={tool.output}>
          <div>
            <h2 id="letter-title" className={`${styles.h2} ${tool.noPrint}`} style={{ textAlign: "left" }}>
              Your letter
            </h2>
            <div className={`${tool.toolbar} ${tool.noPrint}`}>
              <button
                type="button"
                className={styles.button}
                onClick={async () => {
                  const ok = await copyText(text, letterRef.current);
                  setStatus(ok ? "Copied." : "Couldn't copy. Select the text and copy it yourself.");
                }}
              >
                Copy letter
              </button>
              <button type="button" className={tool.secondaryButton} onClick={() => window.print()}>
                Print
              </button>
              <span className={tool.status} role="status" aria-live="polite">
                {status}
              </span>
            </div>
            {edited !== null ? (
              <p className={`${tool.notice} ${tool.noPrint}`}>
                You&apos;ve edited the letter, so changes to the form aren&apos;t applied.{" "}
                <button type="button" className={tool.linkButton} onClick={() => setEdited(null)}>
                  Start over from the form
                </button>
              </p>
            ) : null}
            <label htmlFor="letter-text" className={`${styles.label} ${tool.noPrint}`}>
              Letter text (you can edit it here)
            </label>
            <textarea
              id="letter-text"
              ref={letterRef}
              className={`${tool.letter} ${tool.noPrint}`}
              value={text}
              spellCheck
              onChange={(e) => {
                setEdited(e.currentTarget.value);
                setStatus("");
              }}
            />
            <div className={tool.printOnly}>
              <p className={tool.printLetter}>{text}</p>
            </div>
            <p className={`${tool.hint} ${tool.noPrint}`} style={{ marginTop: 8 }}>
              Use it as the written explanation in your dispute response, and upload the evidence on the right. Check
              every fact before you send it.
            </p>
          </div>

          <div className={tool.printChecklist}>
            <h2 className={styles.h2} style={{ textAlign: "left" }}>
              Evidence to attach
            </h2>
            <ul className={tool.checklist}>
              {result.checklist.map((c) => (
                <li key={c.id}>
                  <span
                    className={`${tool.badge} ${c.have === true ? tool.badgeHave : c.have === false ? tool.badgeMissing : ""}`}
                  >
                    {c.have === true ? "Have it" : c.have === false ? "Find this" : "Check"}
                  </span>
                  <span className={tool.itemName}>{c.item}</span>
                  <span className={tool.itemWhy}>{c.why}</span>
                </li>
              ))}
            </ul>
            {result.tips.length ? (
              <ul className={`${tool.tips} ${tool.noPrint}`}>
                {result.tips.map((t) => (
                  <li key={t}>{t}</li>
                ))}
              </ul>
            ) : null}
            <p className={tool.noPrint} style={{ marginTop: 20 }}>
              <a className={styles.link} href={`/tools/should-i-fight?reason=${input.reason}${input.inquiry ? "&type=inquiry" : ""}`}>
                Not sure it&apos;s worth fighting? Check your evidence
              </a>
            </p>
            {guide ? (
              <p className={tool.noPrint} style={{ marginTop: 20 }}>
                <a className={styles.link} href={`/guides/${guide.slug}`}>
                  {`Read the guide: ${guide.title}`}
                </a>
              </p>
            ) : (
              <p className={`${tool.hint} ${tool.noPrint}`} style={{ marginTop: 20 }}>
                {`There's no guide for "${option?.label ?? "this reason"}" disputes yet. `}
                <a className={styles.link} href="/guides">
                  See all chargeback guides
                </a>
              </p>
            )}
          </div>
        </div>
      </section>

      <section className={`${styles.band} ${tool.noPrint}`} aria-labelledby="cta-title">
        <div className={styles.card}>
          <h3 id="cta-title">Let StorePilot gather this for you</h3>
          <p>
            When a Shopify Payments dispute comes in, StorePilot reads the order, payment checks, tracking, refunds and
            your policies, scores the evidence, tells you whether it&apos;s worth fighting, and drafts the response. You
            review it before anything is sent.
          </p>
          <div className={styles.ctas} style={{ justifyContent: "flex-start", marginTop: 16, marginBottom: 0 }}>
            <a className={styles.primary} href={installHref}>
              Install on my store
            </a>
            {demo ? (
              <a className={styles.secondary} href={demoLinkFor(input.inquiry ? "inquiry" : input.reason, "tool")}>
                Try the live demo
              </a>
            ) : null}
          </div>
        </div>
      </section>

    </PublicPage>
  );
}
