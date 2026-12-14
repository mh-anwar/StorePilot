// The error page for public pages (unknown URLs, retired guide or reason-code
// links, and anything a public loader throws): the site's frame, what went
// wrong in plain words, and the ways on from here. Never a stack trace.
import { useRouteError } from "react-router";
import { errorMessage } from "../../lib/error-page";
import { PublicPage, useInstallHref } from "./site-nav";
import styles from "./styles.module.css";

const WAYS_ON = [
  { href: "/guides", label: "Chargeback guides", body: "What each dispute reason means and the evidence that wins it." },
  { href: "/reason-codes", label: "Reason code lookup", body: "Visa 10.4, Mastercard 4853, Amex F29 and the rest, in plain words." },
  { href: "/tools/should-i-fight", label: "Should I fight it?", body: "Tick the evidence you have and get a fight-or-accept answer." },
];

export function PublicErrorPage({ status, message }: { status: number; message: string }) {
  const installHref = useInstallHref("not_found");
  const notFound = status === 404;
  return (
    <PublicPage>
      <section className={styles.hero}>
        <p className={styles.eyebrow}>{notFound ? "Page not found" : `Error ${status}`}</p>
        <h1 className={styles.name}>{notFound ? "We couldn't find that page" : "Something went wrong"}</h1>
        <p className={styles.pitch}>{message}</p>
        <form method="get" action="/reason-codes" className={styles.form} style={{ margin: "0 auto" }}>
          <label className={styles.label} htmlFor="nf-code">
            Looking for a reason code?
          </label>
          <input id="nf-code" name="code" className={styles.input} placeholder="For example: 10.4, Mastercard 4853, F29" maxLength={60} />
          <button type="submit" className={styles.primary}>
            Look it up
          </button>
        </form>
      </section>
      <section className={styles.band} aria-labelledby="ways-on">
        <h2 id="ways-on" className={styles.h2}>
          Where to next
        </h2>
        <div className={styles.grid3}>
          {WAYS_ON.map((w) => (
            <a key={w.href} href={w.href} className={`${styles.card} ${styles.cardlink}`}>
              <h3>{w.label}</h3>
              <p>{w.body}</p>
            </a>
          ))}
        </div>
        <div className={styles.ctas} style={{ marginTop: 32 }}>
          <a className={styles.secondary} href="/">
            StorePilot home
          </a>
          <a className={styles.secondary} href={installHref}>
            Install on my store
          </a>
        </div>
      </section>
    </PublicPage>
  );
}

/** A route's ErrorBoundary for public pages. */
export function PublicErrorBoundary() {
  return <PublicErrorPage {...errorMessage(useRouteError())} />;
}

/** Meta for a public page that failed: never indexed. */
export const errorMeta = (status = 404) => [
  { title: status === 404 ? "Page not found | StorePilot" : "Something went wrong | StorePilot" },
  { name: "robots", content: "noindex" },
];
