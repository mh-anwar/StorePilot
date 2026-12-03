import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { data, useLoaderData } from "react-router";
import { SettingsView } from "../components/SettingsView";
import { demoContext, demoHeaders } from "../lib/demo/demo.server";
import { DEMO_SHOP_DOMAIN } from "../lib/demo/fixtures";
import { settingsAction, settingsLoader } from "../lib/handlers.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const settings = await settingsLoader(await demoContext(request));
  // Each visitor's store has its own internal domain (demo-<id>.storepilot.local);
  // show the friendly one instead of the visitor's id.
  return data({ ...settings, shop: { ...settings.shop, domain: DEMO_SHOP_DOMAIN } }, { headers: demoHeaders(request) });
};
export const action = async ({ request }: ActionFunctionArgs) =>
  data(await settingsAction(await demoContext(request), request), { headers: demoHeaders(request) });

export default function DemoSettings() {
  const data = useLoaderData<typeof loader>();
  // Remount when the saved settings change so the form shows them (e.g. after reloading policies).
  return <SettingsView key={JSON.stringify(data.shop)} data={data} base="/demo" />;
}
