import { describe, expect, it } from "vitest";
import { CSV_HEADER, csvCell, csvFilename, disputesCsv, type CsvDispute } from "../../app/lib/disputes/csv";

const base: CsvDispute = {
  shopifyId: "gid://shopify/ShopifyPaymentsDispute/880",
  orderName: "#1022",
  type: "CHARGEBACK",
  reason: "PRODUCT_NOT_RECEIVED",
  reasonLabel: "product not received",
  networkReasonCode: "13.1",
  status: "WON",
  amountCents: 12999,
  currencyCode: "USD",
  initiatedAt: new Date("2026-09-24T09:00:00Z"),
  evidenceDueBy: null,
  evidenceSentOn: "2026-10-02T16:00:00Z",
  finalizedOn: "2026-11-15T10:00:00Z",
  decision: "FIGHT",
  score: 82,
};

function parse(csv: string): string[][] {
  // Good enough for these fixtures: no embedded newlines.
  return csv
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split("\r\n")
    .map((line) => {
      const out: string[] = [];
      let cur = "";
      let quoted = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quoted) {
          if (c === '"' && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else if (c === '"') quoted = false;
          else cur += c;
        } else if (c === '"') quoted = true;
        else if (c === ",") {
          out.push(cur);
          cur = "";
        } else cur += c;
      }
      out.push(cur);
      return out;
    });
}

describe("csvCell", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
  });
  it("defuses spreadsheet formulas", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("-1")).toBe("'-1");
    expect(csvCell("@cmd")).toBe("'@cmd");
  });
  it("writes numbers as is and empties for null", () => {
    expect(csvCell(42)).toBe("42");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
  });
});

describe("disputesCsv", () => {
  it("starts with a BOM and the header, one row per dispute", () => {
    const csv = disputesCsv([base]);
    expect(csv.startsWith("﻿")).toBe(true);
    const rows = parse(csv);
    expect(rows[0]).toEqual([...CSV_HEADER]);
    expect(rows).toHaveLength(2);
  });

  it("writes a won dispute with recovered money and plain dates", () => {
    const [, row] = parse(disputesCsv([base]));
    const get = (h: (typeof CSV_HEADER)[number]) => row[CSV_HEADER.indexOf(h)];
    expect(get("Dispute ID")).toBe("880");
    expect(get("Order")).toBe("#1022");
    expect(get("Type")).toBe("Chargeback");
    expect(get("Reason")).toBe("Product not received");
    expect(get("Status")).toBe("Won");
    expect(get("Amount")).toBe("129.99");
    expect(get("Recovered")).toBe("129.99");
    expect(get("Lost")).toBe("0.00");
    expect(get("Opened")).toBe("2026-09-24");
    expect(get("Evidence due")).toBe("");
    expect(get("Evidence sent")).toBe("2026-10-02");
    expect(get("Closed")).toBe("2026-11-15");
    expect(get("Your decision")).toBe("Fight");
    expect(get("Evidence score")).toBe("82");
  });

  it("counts lost and accepted disputes as lost money", () => {
    const rows = parse(
      disputesCsv([
        { ...base, status: "LOST", decision: null, score: null },
        { ...base, status: "ACCEPTED", decision: "ACCEPT", type: "INQUIRY" },
        { ...base, status: "NEEDS_RESPONSE", orderName: null },
      ]),
    ).slice(1);
    const col = (h: (typeof CSV_HEADER)[number]) => rows.map((r) => r[CSV_HEADER.indexOf(h)]);
    expect(col("Lost")).toEqual(["129.99", "129.99", "0.00"]);
    expect(col("Recovered")).toEqual(["0.00", "0.00", "0.00"]);
    expect(col("Type")).toEqual(["Chargeback", "Inquiry", "Chargeback"]);
    expect(col("Your decision")).toEqual(["", "Accept", "Fight"]);
    expect(col("Evidence score")).toEqual(["", "82", "82"]);
    expect(col("Order")).toEqual(["#1022", "#1022", ""]);
  });

  it("is just the header for no disputes", () => {
    expect(parse(disputesCsv([]))).toEqual([[...CSV_HEADER]]);
  });
});

it("names the file by date", () => {
  expect(csvFilename(new Date("2026-12-03T20:00:00Z"))).toBe("storepilot-disputes-2026-12-03.csv");
});
