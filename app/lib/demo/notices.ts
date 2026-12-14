// One-line messages the demo bar shows after a control did nothing, passed as
// ?notice=<key> so they work without JavaScript. Fixed keys only: nothing from
// the URL is ever shown as text. Safe for client code.

export const DEMO_NOTICES = {
  nothing_submitted: "Nothing is waiting on the bank yet. Submit a response to a dispute first, then skip ahead.",
  full: "This demo store has as many disputes as it can hold. Use Start over to add more.",
} as const;

export type DemoNotice = keyof typeof DEMO_NOTICES;

/** `path` with ?notice=<key> set (any earlier notice replaced). */
export function withDemoNotice(path: string, notice: DemoNotice): string {
  const url = new URL(path, "http://demo.invalid");
  url.searchParams.set("notice", notice);
  return url.pathname + url.search + url.hash;
}

/** The message for a ?notice= value, or null for anything unknown. */
export function demoNoticeText(value: string | null): string | null {
  return value && Object.hasOwn(DEMO_NOTICES, value) ? DEMO_NOTICES[value as DemoNotice] : null;
}
