// Read-only text with a Copy button. Without JavaScript the text is still
// there to select by hand.
import { useId, useRef, useState } from "react";
import styles from "./styles.module.css";

async function copyText(text: string, fallback: HTMLTextAreaElement | null): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to selecting the text below.
  }
  if (!fallback) return false;
  fallback.focus();
  fallback.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  }
}

export function CopyBox({ text, label, rows = 18 }: { text: string; label: string; rows?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const [status, setStatus] = useState("");
  return (
    <div className={styles.copybox}>
      <div className={styles.copyrow}>
        <label htmlFor={id} className={styles.label}>
          {label}
        </label>
        <button
          type="button"
          className={styles.button}
          onClick={async () => {
            const ok = await copyText(text, ref.current);
            setStatus(ok ? "Copied." : "Couldn't copy. Select the text and copy it yourself.");
          }}
        >
          Copy letter
        </button>
        <span className={styles.status} role="status" aria-live="polite">
          {status}
        </span>
      </div>
      <textarea id={id} ref={ref} className={styles.lettertext} readOnly rows={rows} value={text} />
    </div>
  );
}
