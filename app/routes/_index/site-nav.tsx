// Page frame, top and footer navigation shared by the public pages (landing,
// guides, tools, reason codes, privacy): a skip link, a <header> banner, one
// <main> and a <footer>, so every public page has the same landmarks.
import type { ReactNode } from "react";
import { useRouteLoaderData } from "react-router";
import { DEFAULT_SITE, installHref, type InstallSource, type PublicSite } from "../../lib/public-site";
import type { loader as rootLoader } from "../../root";
import styles from "./styles.module.css";

/** This server's demo and install settings, from the root loader (DEFAULT_SITE when rendered without it). */
export function usePublicSite(): PublicSite {
  return useRouteLoaderData<typeof rootLoader>("root")?.site ?? DEFAULT_SITE;
}

/** The "Install" href for a button on a page, by where it sits. */
export function useInstallHref(from: InstallSource): string {
  return installHref(usePublicSite(), from);
}

export const TOP_LINKS = [
  { href: "/demo", label: "Demo" },
  { href: "/guides", label: "Guides" },
  { href: "/#tools", label: "Tools" },
  { href: "/#pricing", label: "Pricing" },
] as const;

export function TopNav({ className }: { className?: string } = {}) {
  const site = usePublicSite();
  return (
    <header className={className ? `${styles.topbar} ${className}` : styles.topbar}>
      <nav className={styles.topnav} aria-label="Main">
        <a className={styles.brand} href="/">
          StorePilot
        </a>
        <div className={styles.toplinks}>
          {TOP_LINKS.filter((l) => site.demo || l.href !== "/demo").map((l) => (
            <a key={l.href} className={styles.toplink} href={l.href}>
              {l.label}
            </a>
          ))}
          <a className={styles.topcta} href={installHref(site, "nav")}>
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
  const { demo } = usePublicSite();
  return (
    <footer className={className ? `${styles.footer} ${className}` : styles.footer}>
      <nav className={styles.nav} aria-label="Footer">
        {FOOTER_LINKS.filter((l) => l.href !== skip && (demo || l.href !== "/demo")).map((l) => (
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
export function PublicPage({
  path,
  before,
  chromeClassName,
  children,
}: {
  path?: string;
  before?: ReactNode;
  /** Added to the header and footer (e.g. the letter tool hides them when printing). */
  chromeClassName?: string;
  children: ReactNode;
}) {
  return (
    <div className={styles.page}>
      <a className={styles.skip} href="#main">
        Skip to content
      </a>
      {before}
      <TopNav className={chromeClassName} />
      <main id="main" tabIndex={-1} className={styles.main}>
        {children}
      </main>
      <FooterNav skip={path} className={chromeClassName} />
    </div>
  );
}
