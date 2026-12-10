// Top and footer navigation shared by the public pages (landing, guides, tools).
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

/** The footer links, minus the page you're on (`skip`). `className` adds to the nav's own class. */
export function FooterNav({ skip, className }: { skip?: string; className?: string }) {
  return (
    <nav className={className ? `${styles.nav} ${className}` : styles.nav} aria-label="Footer">
      {FOOTER_LINKS.filter((l) => l.href !== skip).map((l) => (
        <a key={l.href} className={styles.link} href={l.href}>
          {l.label}
        </a>
      ))}
    </nav>
  );
}
