import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { data, useLoaderData } from "react-router";
import { Inbox } from "../components/Inbox";
import { demoContext, demoHeaders } from "../lib/demo/demo.server";
import { inboxAction, inboxLoader } from "../lib/handlers.server";

export const loader = async ({ request }: LoaderFunctionArgs) =>
  data(await inboxLoader(await demoContext(request), request), { headers: demoHeaders(request) });
export const action = async ({ request }: ActionFunctionArgs) =>
  data(await inboxAction(await demoContext(request), request), { headers: demoHeaders(request) });

export default function DemoInbox() {
  return <Inbox data={useLoaderData<typeof loader>()} base="/demo" />;
}
