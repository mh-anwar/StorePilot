// CSV export of disputes for bookkeeping. Pure: rows in, text out. No
// customer details go in the file, only what an accountant needs.

export interface CsvDispute {
  shopifyId: string;
  orderName: string | null;
  type: string;
  reason: string;
  reasonLabel: string;
  networkReasonCode: string | null;
  status: string;
  amountCents: number;
  currencyCode: string;
  initiatedAt: Date | string;
  evidenceDueBy: Date | string | null;
  evidenceSentOn: Date | string | null;
  finalizedOn: Date | string | null;
  decision: string | null;
  score: number | null;
}

const STATUS_TEXT: Record<string, string> = {
  NEEDS_RESPONSE: "Needs response",
  UNDER_REVIEW: "Submitted",
  CHARGE_REFUNDED: "Refunded",
  ACCEPTED: "Accepted",
  WON: "Won",
  LOST: "Lost",
};

export const CSV_HEADER = [
  "Dispute ID",
  "Order",
  "Type",
  "Reason",
  "Network reason code",
  "Status",
  "Amount",
  "Currency",
  "Recovered",
  "Lost",
  "Opened",
  "Evidence due",
  "Evidence sent",
  "Closed",
  "Your decision",
  "Evidence score",
] as const;

/**
 * One CSV field. Quotes when needed, and defuses text that a spreadsheet
 * would run as a formula (=, +, -, @, tab, CR at the start).
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  let s = value;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const day = (v: Date | string | null): string => (v ? new Date(v).toISOString().slice(0, 10) : "");
const money = (cents: number) => (cents / 100).toFixed(2);

export function csvRow(d: CsvDispute): string[] {
  const amount = money(d.amountCents);
  return [
    d.shopifyId.split("/").pop() ?? d.shopifyId,
    d.orderName ?? "",
    d.type === "INQUIRY" ? "Inquiry" : "Chargeback",
    d.reasonLabel ? d.reasonLabel.charAt(0).toUpperCase() + d.reasonLabel.slice(1) : d.reason,
    d.networkReasonCode ?? "",
    STATUS_TEXT[d.status] ?? d.status,
    amount,
    d.currencyCode,
    d.status === "WON" ? amount : "0.00",
    d.status === "LOST" || d.status === "ACCEPTED" ? amount : "0.00",
    day(d.initiatedAt),
    day(d.evidenceDueBy),
    day(d.evidenceSentOn),
    day(d.finalizedOn),
    d.decision === "ACCEPT" ? "Accept" : d.decision === "FIGHT" ? "Fight" : "",
    d.score === null ? "" : String(d.score),
  ];
}

/** The whole file: a BOM so Excel reads UTF-8, a header row, CRLF line ends. */
export function disputesCsv(rows: CsvDispute[]): string {
  const lines = [[...CSV_HEADER], ...rows.map(csvRow)].map((cells) => cells.map(csvCell).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}

export function csvFilename(now = new Date()): string {
  return `storepilot-disputes-${now.toISOString().slice(0, 10)}.csv`;
}
