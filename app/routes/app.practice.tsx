// Practice mode inside the embedded app: the real screens on a sample store
// (lib/demo/demo.server.ts practiceContext), one per installed shop, keyed by
// the shop's domain from the admin session. Nothing here calls the shop's
// Admin API: the practice store has a mock one, so nothing reaches Shopify
// or the bank, and its rows never count toward the real shop.
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Outlet, useNavigation, useSubmit } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { adminContext } from "../lib/app-context.server";
import { practiceContext } from "../lib/demo/demo.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { ctx: real } = await adminContext(request);
  // Seeds the store on first visit, so the page loaders below find it ready.
  await practiceContext(real.shop.domain);
  return null;
};

const SIMULATE = "/app/practice/simulate";

const CONTROLS = [
  { intent: "new_dispute", label: "New sample chargeback" },
  { intent: "decide", label: "Skip ahead: the bank decides" },
  { intent: "reset", label: "Reset practice" },
];

export default function PracticeLayout() {
  const nav = useNavigation();
  const submit = useSubmit();
  const busy = nav.state !== "idle" && nav.formAction === SIMULATE ? String(nav.formData?.get("intent")) : null;
  return (
    <>
      <s-box padding="base">
        <s-banner tone="info" heading="Practice mode: sample disputes, nothing is sent to Shopify or the bank">
          <s-stack gap="base">
            <s-paragraph>
              Try the whole loop on a sample store: open a dispute, check the evidence, edit the response and submit it.
              Then skip ahead to see the bank&apos;s decision. None of this touches your real disputes.
            </s-paragraph>
            <s-stack direction="inline" gap="base" alignItems="center">
              {CONTROLS.map((c) => (
                <s-button
                  key={c.intent}
                  loading={busy === c.intent || undefined}
                  disabled={(busy !== null && busy !== c.intent) || undefined}
                  onClick={() => submit({ intent: c.intent }, { method: "post", action: SIMULATE })}
                >
                  {c.label}
                </s-button>
              ))}
              <s-link href="/app">Back to your disputes</s-link>
            </s-stack>
          </s-stack>
        </s-banner>
      </s-box>
      <Outlet />
    </>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
