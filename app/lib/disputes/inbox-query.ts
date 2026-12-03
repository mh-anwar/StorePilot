// Inbox filters and search, read from and written to the URL query so a
// filtered view survives a reload and can be bookmarked. Client-safe.

export const INBOX_TABS = ["open", "submitted", "won", "lost", "closed", "all"] as const;
export type InboxTab = (typeof INBOX_TABS)[number];

/** The filters shown as buttons. "closed" still works in links (won, lost, accepted, refunded). */
export const INBOX_TAB_LABEL: Partial<Record<InboxTab, string>> = {
  open: "Needs response",
  submitted: "Submitted",
  won: "Won",
  lost: "Lost",
  all: "All",
};

export interface InboxQuery {
  tab: InboxTab;
  /** Free-text search over order name, customer name and email, trimmed. "" when not searching. */
  q: string;
}

const MAX_QUERY = 100;

export function parseInboxQuery(params: URLSearchParams): InboxQuery {
  const raw = params.get("tab");
  const tab = (INBOX_TABS as readonly string[]).includes(raw ?? "") ? (raw as InboxTab) : "open";
  const q = (params.get("q") ?? "").trim().slice(0, MAX_QUERY);
  return { tab, q };
}

/** A link to the inbox with these filters. Defaults are left out to keep URLs short. */
export function inboxHref(base: string, query: Partial<InboxQuery>): string {
  const params = new URLSearchParams();
  if (query.tab && query.tab !== "open") params.set("tab", query.tab);
  if (query.q?.trim()) params.set("q", query.q.trim());
  const s = params.toString();
  return s ? `${base}?${s}` : base;
}

/** Prisma `where` fragment for a tab. */
export function statusWhere(tab: InboxTab): { status?: string | { in: string[] } } {
  switch (tab) {
    case "open":
      return { status: "NEEDS_RESPONSE" };
    case "submitted":
      return { status: "UNDER_REVIEW" };
    case "won":
      return { status: "WON" };
    case "lost":
      return { status: "LOST" };
    case "closed":
      return { status: { in: ["WON", "LOST", "ACCEPTED", "CHARGE_REFUNDED"] } };
    default:
      return {};
  }
}

export interface Searchable {
  orderName: string | null;
  customerName?: string | null;
  customerEmail?: string | null;
  /** gid://shopify/ShopifyPaymentsDispute/123: the number is searchable too. */
  shopifyId?: string | null;
}

const fold = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

/**
 * Every word of the query must appear in one of the fields (case- and
 * accent-insensitive). A leading "#" is optional for order names, so "1019"
 * and "#1019" both find order #1019.
 */
export function matchesSearch(row: Searchable, q: string): boolean {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const disputeNumber = row.shopifyId?.split("/").pop() ?? "";
  const haystack = [row.orderName, row.customerName, row.customerEmail, disputeNumber]
    .filter((v): v is string => Boolean(v))
    .map(fold);
  return words.every((w) => {
    const word = w.replace(/^#/, "");
    return word === "" || haystack.some((h) => h.includes(word));
  });
}
