// "Download evidence packet (PDF)" on the dispute page. Fetched rather than
// linked so the request carries App Bridge's session token inside Shopify
// admin (same as the CSV export), then saved from a blob URL.
//
// Next to it, "Attach to Shopify dispute" when the server has ATTACH_PACKET=on
// (asked from ./attach-packet, so the button stays hidden otherwise). Attaching
// saves the PDF with the dispute's evidence in Shopify; it never submits.
import { useEffect, useState } from "react";

type Status = { enabled: boolean; canAttach: boolean; reason: string | null };
type Result = { ok: true; message: string } | { ok: false; error: string };

/** /app/disputes/:id/packet.pdf -> /app/disputes/:id/attach-packet */
export function attachHrefFor(href: string): string {
  return href.replace(/\/packet\.pdf$/, "/attach-packet");
}

/**
 * What to show when the download fails. The packet route answers its own
 * refusals in short plain text ("Dispute not found"); anything else (a gateway's
 * HTML error page, a JSON blob) is never put on the page.
 */
export async function downloadErrorText(res: Response): Promise<string> {
  const type = res.headers.get("Content-Type") ?? "";
  const body = type.startsWith("text/plain") ? (await res.text().catch(() => "")).trim() : "";
  if (body && body.length <= 200 && !/[<>{}]/.test(body)) return body.endsWith(".") ? body : `${body}.`;
  if (res.status === 401 || res.status === 403) return "Your session with Shopify ran out. Reload the page and try again.";
  if (res.status === 404 || res.status === 410) return "This packet isn't available. Reload the page to see the dispute as it is now.";
  return "The packet couldn't be made just now. Try again in a moment.";
}

/** `editable`: the dispute still takes evidence. Once it doesn't, the PDF is only a record. */
export function PacketDownload({ href, editable = true }: { href: string; editable?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attachHref = attachHrefFor(href);
  const [status, setStatus] = useState<Status | null>(null);
  const [attaching, setAttaching] = useState(false);
  const [attachResult, setAttachResult] = useState<Result | null>(null);

  useEffect(() => {
    let live = true;
    fetch(attachHref, { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? (res.json() as Promise<Status>) : null))
      .then((s) => {
        if (live) setStatus(s);
      })
      .catch(() => undefined); // no button is the safe answer
    return () => {
      live = false;
    };
  }, [attachHref]);

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(href, { headers: { Accept: "application/pdf" } });
      if (!res.ok) {
        setError(await downloadErrorText(res));
        return;
      }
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
      console.error("[packet] download failed", e);
      setError("The packet couldn't be downloaded. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const attach = async () => {
    setAttaching(true);
    setAttachResult(null);
    try {
      const res = await fetch(attachHref, { method: "POST", headers: { Accept: "application/json" } });
      if (!res.ok) {
        setAttachResult({ ok: false, error: await downloadErrorText(res) });
        return;
      }
      setAttachResult((await res.json()) as Result);
    } catch (e) {
      console.error("[packet] attach failed", e);
      setAttachResult({ ok: false, error: "StorePilot couldn't be reached. Check your connection and try again." });
    } finally {
      setAttaching(false);
    }
  };

  const showAttach = editable && Boolean(status?.enabled && status.canAttach);
  return (
    <s-stack gap="small-200">
      <s-stack direction="inline" gap="small-200">
        <s-button icon="download" loading={busy || undefined} onClick={() => void download()}>
          Download evidence packet (PDF)
        </s-button>
        {showAttach ? (
          <s-button icon="upload" loading={attaching || undefined} onClick={() => void attach()}>
            Attach to Shopify dispute
          </s-button>
        ) : null}
      </s-stack>
      <s-text color="subdued">
        {!editable
          ? "A copy of the evidence for your records."
          : showAttach
            ? "Attaching saves the PDF with your evidence in Shopify. Nothing goes to the bank until you submit."
            : "Upload it in Shopify's dispute page as a supporting document, before you submit."}
      </s-text>
      {error ? <s-text tone="critical">{`The packet didn't download. ${error}`}</s-text> : null}
      {attachResult ? (
        attachResult.ok ? (
          <s-text tone="success">{attachResult.message}</s-text>
        ) : (
          <s-text tone="critical">{`The packet wasn't attached. ${attachResult.error}`}</s-text>
        )
      ) : null}
    </s-stack>
  );
}
