// The embedded app's navigation (Shopify admin's sidebar under StorePilot).
export function AppNav() {
  return (
    <s-app-nav>
      <s-link href="/app">Disputes</s-link>
      <s-link href="/app/insights">Insights</s-link>
      <s-link href="/app/settings">Settings</s-link>
      <s-link href="/app/billing">Plans</s-link>
    </s-app-nav>
  );
}
