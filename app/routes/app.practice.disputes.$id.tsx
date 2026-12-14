// Practice dispute page: the real DisputeView on the shop's practice store (see app.practice.tsx).
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { redirect, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { RouteErrorPage } from "../components/AppErrorPage";
import { DisputeView } from "../components/DisputeView";
import { adminContext } from "../lib/app-context.server";
import { practiceContext } from "../lib/demo/demo.server";
import { detailAction, detailLoader } from "../lib/handlers.server";

async function practice(request: Request) {
  const { ctx } = await adminContext(request);
  return practiceContext(ctx.shop.domain);
}

/** The embedded-app parameters a full page load needs to stay signed in. */
function embeddedParams(request: Request): string {
  const from = new URL(request.url).searchParams;
  const keep = new URLSearchParams();
  for (const k of ["embedded", "shop", "host", "locale"]) {
    const v = from.get(k);
    if (v) keep.set(k, v);
  }
  const s = keep.toString();
  return s ? `?${s}` : "";
}

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const ctx = await practice(request);
  try {
    return await detailLoader(ctx, params.id!);
  } catch (error) {
    // Practice stores reset and expire: an old link lands on the practice inbox, not an error.
    if (error instanceof Response && error.status === 404) throw redirect(`/app/practice${embeddedParams(request)}`);
    throw error;
  }
};

export const action = async ({ request, params }: ActionFunctionArgs) => detailAction(await practice(request), params.id!, request);

export default function PracticeDispute() {
  const data = useLoaderData<typeof loader>();
  return <DisputeView key={data.dispute.id} data={data} base="/app/practice" />;
}

export function ErrorBoundary() {
  return <RouteErrorPage base="/app/practice" />;
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
