import type { VatBoxKey } from "../vat/types.js";

export const PAYROLL_METRICS = [
  "grossPayPence",
  "incomeTaxPence",
  "employeeNiPence",
  "employerNiPence",
  "netPayPence",
] as const;

export type PayrollMetric = (typeof PAYROLL_METRICS)[number];

export interface PayrollComparisonAmounts {
  grossPayPence: number;
  incomeTaxPence: number;
  employeeNiPence: number;
  employerNiPence: number;
  netPayPence: number;
}

export interface PayrollComparisonRow {
  pubId: string;
  employeeReference: string;
  periodEnd: string;
  amounts: PayrollComparisonAmounts;
}

export interface VatComparisonRow {
  pubId: string;
  periodEnd: string;
  boxes: Record<VatBoxKey, number>;
}

export interface MetricComparison {
  sourcePence: number | null;
  shadowPence: number | null;
  variancePence: number | null;
  reason: string;
}

export type ReconciliationRowStatus =
  | "matched"
  | "variance"
  | "missing-shadow"
  | "missing-source";

export interface ReconciliationRow<Metric extends string> {
  dimensions: Record<string, string>;
  status: ReconciliationRowStatus;
  metrics: Record<Metric, MetricComparison>;
}

export interface ReconciliationReport<Metric extends string> {
  pubId: string;
  kind: "payroll" | "vat";
  status: "matched" | "variance";
  rows: ReconciliationRow<Metric>[];
  totals: Record<Metric, MetricComparison>;
}

export type VatMetric = VatBoxKey;
