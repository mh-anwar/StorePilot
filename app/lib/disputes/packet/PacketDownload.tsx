// "Download evidence packet (PDF)" on the dispute page. Fetched rather than
// linked so the request carries App Bridge's session token inside Shopify
// admin (same as the CSV export), then saved from a blob URL.
import { useState } from "react";

export function PacketDownload({ href }: { href: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(href, { headers: { Accept: "application/pdf" } });
      if (!res.ok) throw new Error((await res.text().catch(() => "")) || `The server answered ${res.status}.`);
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "evidence.pdf";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setError(`${e instanceof Error ? e.message : "Something went wrong."} Try again in a moment.`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <s-stack gap="small-200">
      <s-stack direction="inline">
        <s-button icon="download" loading={busy || undefined} onClick={() => void download()}>
          Download evidence packet (PDF)
        </s-button>
      </s-stack>
      <s-text color="subdued">Upload it in Shopify&apos;s dispute page as a supporting document.</s-text>
      {error ? <s-text tone="critical">{`The packet didn't download. ${error}`}</s-text> : null}
    </s-stack>
  );
}
