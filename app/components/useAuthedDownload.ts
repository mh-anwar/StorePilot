// Downloads a file from one of the app's resource routes. Inside Shopify admin
// a plain link (or target=_blank) loses App Bridge's session token, so the
// route can't authenticate the request; fetch() inside the embedded app carries
// it. The response is then saved from a blob URL. Same approach as the CSV
// export and the evidence packet PDF.
import { useState } from "react";

/** Merchant wording for a failed download, by HTTP status. Never the response body. */
export function downloadErrorText(status: number): string {
  if (status === 401 || status === 403) return "Your session in StorePilot ran out. Reload the app and try again.";
  if (status === 404 || status === 410) return "This file is no longer available.";
  return "Something went wrong on our side. Try again in a moment.";
}

export function useAuthedDownload() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const download = async (href: string, fallbackName: string) => {
    setBusy(href);
    setError(null);
    try {
      const res = await fetch(href);
      if (!res.ok) {
        setError(downloadErrorText(res.status));
        return;
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? fallbackName;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      setError("The download didn't start. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  };

  return { download, busy, error };
}
