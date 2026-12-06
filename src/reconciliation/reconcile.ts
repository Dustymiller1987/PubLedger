import { assertFinanceRole, assertPayrollRole, assertPubContext, type PubContext } from "../domain/pub-context.js";
import { assertIsoDate } from "../payroll/money.js";
import { buildPayslipModel } from "../payroll/payslip-model.js";
import type { PayslipModel } from "../payroll/types.js";
import { VAT_BOX_KEYS } from "../vat/types.js";
import type { VatReturnFigures } from "../vat/types.js";
import {
  PAYROLL_METRICS,
  type MetricComparison,
  type PayrollComparisonAmounts,
  type PayrollComparisonRow,
  type PayrollMetric,
  type ReconciliationReport,
  type ReconciliationRow,
  type VatComparisonRow,
  type VatMetric,
} from "./types.js";

type Snapshot<Metric extends string> = {
  key: string;
  dimensions: Record<string, string>;
  amounts: Record<Metric, number>;
};

export function reconcilePayroll(
  context: PubContext,
  sourceRows: PayrollComparisonRow[],
  calculatedPayslips: PayslipModel[],
): ReconciliationReport<PayrollMetric> {
  const calculatedRows = calculatedPayslips.map((payslip) =>
    payrollModelToComparisonRow(context, payslip),
  );
  return reconcilePayrollRows(context, sourceRows, calculatedRows);
}

export function reconcilePayrollRows(
  context: PubContext,
  sourceRows: PayrollComparisonRow[],
  shadowRows: PayrollComparisonRow[],
): ReconciliationReport<PayrollMetric> {
  assertPayrollRole(context);
  const source = sourceRows.map((row) => {
    assertPubContext(context, row.pubId);
    assertPayrollAmounts(row.amounts);
    assertIsoDate(row.periodEnd, "Payroll comparison period end");
    const employeeReference = requiredReference(row.employeeReference);
    return {
      key: `${employeeReference.toLowerCase()}|${row.periodEnd}`,
      dimensions: { employeeReference, periodEnd: row.periodEnd },
      amounts: row.amounts,
    };
  });
  const shadow = shadowRows.map((row) => {
    assertPubContext(context, row.pubId);
    assertPayrollAmounts(row.amounts);
    assertIsoDate(row.periodEnd, "Shadow payroll comparison period end");
    const employeeReference = requiredReference(row.employeeReference);
    return {
      key: `${employeeReference.toLowerCase()}|${row.periodEnd}`,
      dimensions: { employeeReference, periodEnd: row.periodEnd },
      amounts: row.amounts,
    };
  });
  return buildReport(context.pubId, "payroll", source, shadow, PAYROLL_METRICS);
}

export function reconcileVat(
  context: PubContext,
  sourceRows: VatComparisonRow[],
  calculatedReturns: VatReturnFigures[],
): ReconciliationReport<VatMetric> {
  assertFinanceRole(context);
  const source = sourceRows.map((row) => {
    assertPubContext(context, row.pubId);
    assertIsoDate(row.periodEnd, "VAT comparison period end");
    assertAmounts(row.boxes, VAT_BOX_KEYS);
    return {
      key: row.periodEnd,
      dimensions: { periodEnd: row.periodEnd },
      amounts: row.boxes,
    };
  });
  const shadow = calculatedReturns.map((row) => {
    assertPubContext(context, row.pubId);
    assertIsoDate(row.periodEnd, "Calculated VAT period end");
    assertAmounts(row.boxes, VAT_BOX_KEYS);
    return {
      key: row.periodEnd,
      dimensions: { periodEnd: row.periodEnd },
      amounts: row.boxes,
    };
  });
  return buildReport(context.pubId, "vat", source, shadow, VAT_BOX_KEYS);
}

export function payrollModelToComparisonRow(
  context: PubContext,
  input: PayslipModel,
): PayrollComparisonRow {
  assertPayrollRole(context);
  const payslip = buildPayslipModel(input);
  assertPubContext(context, payslip.pubId);
  assertIsoDate(payslip.period.endDate, "Payslip period end");

  const employeeReference = requiredReference(payslip.employee.reference);
  return {
    pubId: payslip.pubId,
    employeeReference,
    periodEnd: payslip.period.endDate,
    amounts: {
      grossPayPence: payslip.earnings.grossPayPence,
      incomeTaxPence: amountFromPayslip(payslip, "PAYE Income Tax"),
      employeeNiPence: amountFromPayslip(payslip, "Employee National Insurance"),
      employerNiPence: payslip.employerContributions.employerNiPence,
      netPayPence: payslip.netPayPence,
    },
  };
}

function amountFromPayslip(payslip: PayslipModel, description: string): number {
  const lines = payslip.deductions.lines.filter((line) => line.description === description);
  if (lines.length === 0) {
    throw new RangeError(`Payslip is missing its ${description} deduction line.`);
  }
  const amount = lines.reduce((total, line) => total + line.amountPence, 0);
  assertIntegerPence(amount, description);
  return amount;
}

function buildReport<Metric extends string>(
  pubId: string,
  kind: ReconciliationReport<Metric>["kind"],
  sourceRows: Snapshot<Metric>[],
  shadowRows: Snapshot<Metric>[],
  metrics: readonly Metric[],
): ReconciliationReport<Metric> {
  if (sourceRows.length === 0 || shadowRows.length === 0) {
    throw new RangeError("Both source and shadow figures are required for reconciliation.");
  }

  const source = uniqueRows(sourceRows, "Source");
  const shadow = uniqueRows(shadowRows, "Shadow");
  const keys = [...new Set([...source.keys(), ...shadow.keys()])].sort();
  const rows = keys.map((key) => {
    const sourceRow = source.get(key);
    const shadowRow = shadow.get(key);
    const dimensions = sourceRow?.dimensions ?? shadowRow?.dimensions;
    if (!dimensions) {
      throw new RangeError("Reconciliation row has no source or shadow dimensions.");
    }
    const metricResults = Object.fromEntries(
      metrics.map((metric) => [
        metric,
        compareMetric(
          sourceRow?.amounts[metric] ?? null,
          shadowRow?.amounts[metric] ?? null,
          kind,
          metric,
        ),
      ]),
    ) as Record<Metric, MetricComparison>;
    const hasVariance = metrics.some((metric) => {
      const variancePence = metricResults[metric].variancePence;
      return variancePence !== null && variancePence !== 0;
    });
    const status = !sourceRow
      ? "missing-source"
      : !shadowRow
        ? "missing-shadow"
        : hasVariance
          ? "variance"
          : "matched";

    return { dimensions, status, metrics: metricResults } satisfies ReconciliationRow<Metric>;
  });

  const totals = Object.fromEntries(
    metrics.map((metric) => {
      const sourceTotal = sumMetric(sourceRows, metric);
      const shadowTotal = sumMetric(shadowRows, metric);
      return [metric, compareMetric(sourceTotal, shadowTotal, kind, metric)];
    }),
  ) as Record<Metric, MetricComparison>;

  return {
    pubId,
    kind,
    status: rows.some((row) => row.status !== "matched") ? "variance" : "matched",
    rows,
    totals,
  };
}

function compareMetric(
  sourcePence: number | null,
  shadowPence: number | null,
  kind: ReconciliationReport<string>["kind"],
  metric: string,
): MetricComparison {
  if (sourcePence === null || shadowPence === null) {
    return {
      sourcePence,
      shadowPence,
      variancePence: null,
      reason:
        sourcePence === null
          ? "No corresponding source CSV row was found."
          : "No corresponding shadow calculation was found.",
    };
  }
  const variancePence = shadowPence - sourcePence;
  assertIntegerPence(variancePence, "Variance");
  return {
    sourcePence,
    shadowPence,
    variancePence,
    reason:
      variancePence === 0
        ? "Matches to the penny."
        : `Check the source column mapping and ${likelyVarianceChecks(kind, metric)}. This variance alone does not identify a cause.`,
  };
}

function likelyVarianceChecks(
  kind: ReconciliationReport<string>["kind"],
  metric: string,
): string {
  if (kind === "payroll") {
    const payrollChecks: Record<string, string> = {
      grossPayPence: "hours, rates, overtime, holiday pay, tronc and other earnings",
      incomeTaxPence: "tax code and region, period and YTD figures, pension tax treatment and taxable pay",
      employeeNiPence: "NI category, pay period, NI-able pay and thresholds",
      employerNiPence: "employer NI category, pay period, NI-able pay and thresholds",
      netPayPence: "gross pay, tax, employee NI, pension, loan and other deductions",
    };
    return payrollChecks[metric] ?? "pay-period alignment and payroll figures";
  }

  const vatChecks: Record<string, string> = {
    box1: "output-tax rates and sales classification",
    box2: "qualifying acquisitions included in the return",
    box3: "the sum of VAT due in Boxes 1 and 2",
    box4: "recoverable input VAT and purchase classification",
    box5: "the difference between Boxes 3 and 4",
    box6: "sales values excluding VAT and return-period cut-off",
    box7: "purchase values excluding VAT and return-period cut-off",
    box8: "qualifying dispatches and their value",
    box9: "qualifying acquisitions and their value",
  };
  return vatChecks[metric] ?? "return-period classification and VAT figures";
}

function uniqueRows<Metric extends string>(
  rows: Snapshot<Metric>[],
  label: string,
): Map<string, Snapshot<Metric>> {
  const indexed = new Map<string, Snapshot<Metric>>();
  for (const row of rows) {
    if (indexed.has(row.key)) {
      throw new RangeError(`${label} contains duplicate comparison keys.`);
    }
    indexed.set(row.key, row);
  }
  return indexed;
}

function sumMetric<Metric extends string>(
  rows: Snapshot<Metric>[],
  metric: Metric,
): number {
  const total = rows.reduce((sum, row) => sum + row.amounts[metric], 0);
  assertIntegerPence(total, `Total ${metric}`);
  return total;
}

function assertPayrollAmounts(amounts: PayrollComparisonAmounts): void {
  assertAmounts(amounts, PAYROLL_METRICS);
}

function assertAmounts<Metric extends string>(
  amounts: Record<Metric, number>,
  metrics: readonly Metric[],
): void {
  for (const metric of metrics) {
    assertIntegerPence(amounts[metric], metric);
  }
}

function assertIntegerPence(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be a safe integer number of pence.`);
  }
}

function requiredReference(value: string): string {
  const reference = value.trim();
  if (!reference || reference.length > 80 || /[\u0000-\u001f\u007f]/.test(reference)) {
    throw new RangeError("A valid employee reference is required for reconciliation.");
  }
  return reference;
}
