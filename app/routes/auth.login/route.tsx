import { redirect, type LoaderFunctionArgs } from "react-router";
import { login } from "../../shopify.server";

// Preserve the SDK's redirect for a Shopify launch. Missing or invalid
// context goes back to the listing instructions without asking for a domain.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  if (new URL(request.url).searchParams.has("shop")) await login(request);
  return redirect("/#install");
};

export const action = () => redirect("/#install");
