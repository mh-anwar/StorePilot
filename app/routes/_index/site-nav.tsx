// Page frame, top and footer navigation shared by the public pages (landing,
// guides, tools, reason codes, privacy): a skip link, a <header> banner, one
// <main> and a <footer>, so every public page has the same landmarks.
import type { ReactNode } from "react";
import styles from "./styles.module.css";

export const TOP_LINKS = [
  { href: "/demo", label: "Demo" },
  { href: "/guides", label: "Guides" },
  { href: "/#tools", label: "Tools" },
  { href: "/#pricing", label: "Pricing" },
] as const;

export function TopNav() {
  return (
    <header className={styles.topbar}>
      <nav className={styles.topnav} aria-label="Main">
        <a className={styles.brand} href="/">
          StorePilot
        </a>
        <div className={styles.toplinks}>
          {TOP_LINKS.map((l) => (
            <a key={l.href} className={styles.toplink} href={l.href}>
              {l.label}
            </a>
          ))}
          <a className={styles.topcta} href="/#install">
            Install
          </a>
        </div>
      </nav>
    </header>
  );
}

export const FOOTER_LINKS = [
  { href: "/", label: "StorePilot" },
  { href: "/demo", label: "Demo" },
  { href: "/guides", label: "Chargeback guides" },
  { href: "/tools/should-i-fight", label: "Should I fight it?" },
  { href: "/tools/response-letter", label: "Letter generator" },
  { href: "/calculator", label: "Fee calculator" },
  { href: "/compare/percentage-fee-chargeback-services", label: "Flat fee vs percentage" },
  { href: "/reason-codes", label: "Reason codes" },
  { href: "/privacy", label: "Privacy" },
] as const;

/** The footer links, minus the page you're on (`skip`). `className` adds to the footer's own class. */
export function FooterNav({ skip, className }: { skip?: string; className?: string }) {
  return (
    <footer className={className ? `${styles.footer} ${className}` : styles.footer}>
      <nav className={styles.nav} aria-label="Footer">
        {FOOTER_LINKS.filter((l) => l.href !== skip).map((l) => (
          <a key={l.href} className={styles.link} href={l.href}>
            {l.label}
          </a>
        ))}
      </nav>
    </footer>
  );
}

/**
 * The frame every public page renders in. `path` is the page's own URL, left
 * out of the footer links. Structured data and other head-ish extras go in
 * `before` so they sit outside <main>.
 */
export function PublicPage({ path, before, children }: { path?: string; before?: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.page}>
      <a className={styles.skip} href="#main">
        Skip to content
      </a>
      {before}
      <TopNav />
      <main id="main" tabIndex={-1} className={styles.main}>
        {children}
      </main>
      <FooterNav skip={path} />
    </div>
  );
}
