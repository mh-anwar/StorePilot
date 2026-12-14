// Practice inbox: the real Inbox on the shop's practice store (see app.practice.tsx).
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { RouteErrorPage } from "../components/AppErrorPage";
import { Inbox } from "../components/Inbox";
import { adminContext } from "../lib/app-context.server";
import { practiceContext } from "../lib/demo/demo.server";
import { inboxAction, inboxLoader } from "../lib/handlers.server";

/** The admin session only names the shop; everything else runs on the practice store. */
async function practice(request: Request) {
  const { ctx } = await adminContext(request);
  return practiceContext(ctx.shop.domain);
}

export const loader = async ({ request }: LoaderFunctionArgs) => inboxLoader(await practice(request), request);

export const action = async ({ request }: ActionFunctionArgs) => inboxAction(await practice(request), request);

export default function PracticeInbox() {
  return <Inbox data={useLoaderData<typeof loader>()} base="/app/practice" />;
}

export function ErrorBoundary() {
  return <RouteErrorPage base="/app/practice" />;
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
