// A way into practice mode (/app/practice): the app's screens on sample
// disputes, inside Shopify admin, with nothing sent to Shopify or the bank.
// For places a new merchant has nothing to do yet: the empty inbox and the
// setup guide.

import type { ReactNode } from "react";

export const PRACTICE_PATH = "/app/practice";

export function PracticeLink({
  as = "button",
  variant,
  children = "Practice on sample disputes",
}: {
  /** A button (default) or an inline text link. */
  as?: "button" | "link";
  variant?: "primary" | "secondary" | "tertiary";
  children?: ReactNode;
}) {
  if (as === "link") return <s-link href={PRACTICE_PATH}>{children}</s-link>;
  return (
    <s-button href={PRACTICE_PATH} variant={variant}>
      {children}
    </s-button>
  );
}
