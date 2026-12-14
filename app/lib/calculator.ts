// "Keep 100% vs pay 25%": what a year of chargeback recoveries costs with a
// percentage-fee service versus a StorePilot plan. Client-safe and pure, so the
// public /calculator page can recompute as the visitor types.

import { PLANS, type Plan } from "./billing/plans";

export interface CalculatorInput {
  disputesPerMonth: number;
  averageAmount: number; // in dollars
  winRate: number; // 0..100, share of fought disputes won
  feePercent: number; // what a contingency service keeps, e.g. 25
}

export interface CalculatorResult {
  /** The fee actually used in the math (clamped to 0..100), for labels. */
  feePercent: number;
  recoveredPerYear: number;
  serviceFeePerYear: number;
  plan: Plan;
  planCostPerYear: number;
  savingsPerYear: number;
}

/** Cheapest plan whose monthly pack allowance covers the dispute volume. */
export function planForVolume(disputesPerMonth: number): Plan {
  for (const p of [PLANS.free, PLANS.growth, PLANS.pro]) {
    if (disputesPerMonth <= p.packsPerMonth) return p;
  }
  return PLANS.pro;
}

const clamp = (n: number, lo: number, hi: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo);

export function calculate(raw: CalculatorInput): CalculatorResult {
  const disputes = clamp(raw.disputesPerMonth, 0, 10_000);
  const amount = clamp(raw.averageAmount, 0, 1_000_000);
  const winRate = clamp(raw.winRate, 0, 100) / 100;
  const feePercent = clamp(raw.feePercent, 0, 100);
  const fee = feePercent / 100;

  const recoveredPerYear = disputes * 12 * amount * winRate;
  const serviceFeePerYear = recoveredPerYear * fee;
  const plan = planForVolume(Math.ceil(disputes));
  const planCostPerYear = plan.priceUsd * 12;
  return {
    feePercent,
    recoveredPerYear,
    serviceFeePerYear,
    plan,
    planCostPerYear,
    savingsPerYear: serviceFeePerYear - planCostPerYear,
  };
}

export const CALCULATOR_DEFAULTS: CalculatorInput = {
  disputesPerMonth: 4,
  averageAmount: 120,
  winRate: 45,
  feePercent: 25,
};

/** Whole dollars for the calculator pages: "$1,250". */
export const dollars = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);

/**
 * The one-line verdict both calculator pages show. Rounded to whole dollars
 * first, so a few cents either way reads as "about the same", never "$0 more".
 */
export function savingsSentence(r: Pick<CalculatorResult, "savingsPerYear">): string {
  const s = Math.round(r.savingsPerYear);
  if (s > 0) return `At these numbers a flat price leaves you ${dollars(s)} more a year.`;
  if (s < 0) {
    return `At these numbers the percentage service costs ${dollars(-s)} less a year. If you win little, a flat price may not pay off.`;
  }
  return "At these numbers both cost about the same.";
}

const KEYS: Array<keyof CalculatorInput> = ["disputesPerMonth", "averageAmount", "winRate", "feePercent"];

/** Calculator inputs from the URL, so the numbers work (and can be shared) without JavaScript. */
export function calculatorFromParams(params: URLSearchParams): CalculatorInput {
  const out = { ...CALCULATOR_DEFAULTS };
  for (const k of KEYS) {
    const raw = params.get(k);
    const n = raw === null || raw.trim() === "" ? NaN : Number(raw);
    if (Number.isFinite(n) && n >= 0) out[k] = n;
  }
  return out;
}
