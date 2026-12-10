// "How disputes like this went": the shop's own record on this dispute's
// reason (benchmarkLines in lib/disputes/stats.ts), and the anonymized win
// rate across stores when enough of them contribute. Renders nothing when
// there's no history yet.

import type { Assessment } from "../../lib/disputes/types";
import { benchmarkLines, type DisputeBenchmark } from "../../lib/disputes/stats";

export function Benchmark({ data }: { data: { assessment: Assessment | null; benchmark?: DisputeBenchmark | null } }) {
  if (!data.benchmark) return null;
  const lines = benchmarkLines(data.benchmark, data.assessment?.checklist);
  if (!lines.own.length && !lines.network) return null;
  return (
    <s-section heading="How disputes like this went">
      <s-stack gap="small-200">
        {lines.own.length ? <s-paragraph>{lines.own.join(" ")}</s-paragraph> : null}
        {lines.items.length ? (
          <s-unordered-list>
            {lines.items.map((t) => (
              <s-list-item key={t}>{t}</s-list-item>
            ))}
          </s-unordered-list>
        ) : null}
        {lines.network ? <s-text color="subdued">{lines.network}</s-text> : null}
      </s-stack>
    </s-section>
  );
}
