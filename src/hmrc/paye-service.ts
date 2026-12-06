import {
  assertPayrollRole,
  assertPubContext,
  type PubContext,
} from "../domain/pub-context.js";
import { assertIsoDate } from "../payroll/money.js";
import { buildPayslipModel } from "../payroll/payslip-model.js";
import type { PayslipModel } from "../payroll/types.js";
import { HmrcIntegrationNotConfiguredError } from "./types.js";

export interface HmrcPayrollEmployeeDraft {
  employeeId: string;
  employeeReference: string;
  fullName: string;
  jobTitle: string;
  taxCode: string;
  taxRegion: PayslipModel["payrollDetails"]["taxRegion"];
  niCategory: string;
  hoursWorked: number;
  grossPayPence: number;
  taxablePayPence: number;
  incomeTaxPence: number;
  employeeNiPence: number;
  employerNiPence: number;
  employeePensionDeductionPence: number;
  employerPensionPence: number;
  netPayPence: number;
  yearToDate: Pick<
    PayslipModel["yearToDate"],
    | "grossPayPence"
    | "taxablePayPence"
    | "incomeTaxPence"
    | "employeeNiPence"
    | "pensionPence"
    | "netPayPence"
  >;
  warnings: string[];
}

export interface HmrcPayrollRunDraft {
  formatVersion: "1.0";
  status: "shadow-export-only-not-for-submission";
  pubId: string;
  employerLegalName: string;
  taxYear: string;
  period: PayslipModel["period"];
  employees: HmrcPayrollEmployeeDraft[];
}

export interface HmrcEpsDraft {
  formatVersion: "1.0";
  status: "shadow-export-only-not-for-submission";
  pubId: string;
  taxYear: string;
  taxPeriodNumber: number;
  periodEnd: string;
}

export type PayrollExportFormat = "json" | "csv";

export interface HmrcPayeService {
  createRunDraft(context: PubContext, payslips: PayslipModel[]): HmrcPayrollRunDraft;
  exportRun(
    context: PubContext,
    payslips: PayslipModel[],
    format: PayrollExportFormat,
  ): string;
  serializeFpsXml(context: PubContext, draft: HmrcPayrollRunDraft): string;
  serializeEpsXml(context: PubContext, draft: HmrcEpsDraft): string;
}

export class ShadowHmrcPayeService implements HmrcPayeService {
  createRunDraft(context: PubContext, payslips: PayslipModel[]): HmrcPayrollRunDraft {
    assertPayrollRole(context);
    if (payslips.length === 0) {
      throw new RangeError("At least one payslip is required for a payroll run export.");
    }

    const validatedPayslips = payslips.map((payslip) => buildPayslipModel(payslip));
    const first = validatedPayslips[0];
    for (const payslip of validatedPayslips) {
      assertPubContext(context, payslip.pubId);
      assertPayrollPeriod(payslip.period);
      if (
        payslip.status !== "shadow-calculation-only" ||
        payslip.yearToDate.pubId !== context.pubId ||
        payslip.yearToDate.employeeId !== payslip.employee.id
      ) {
        throw new RangeError("Payroll run contains an invalid or mismatched shadow payslip.");
      }
      if (
        payslip.employerLegalName !== first.employerLegalName ||
        payslip.payrollDetails.taxYear !== first.payrollDetails.taxYear ||
        !samePeriod(payslip.period, first.period)
      ) {
        throw new RangeError("Payroll run payslips must share a pub, employer, tax year and period.");
      }
      if (
        !payslip.employee.id.trim() ||
        !payslip.employee.reference.trim() ||
        !payslip.employee.fullName.trim()
      ) {
        throw new RangeError("Every payroll run employee needs an ID, reference and name.");
      }
    }

    const employeeIds = validatedPayslips.map((payslip) => payslip.employee.id);
    const employeeReferences = validatedPayslips.map((payslip) =>
      payslip.employee.reference.toLowerCase(),
    );
    if (
      new Set(employeeIds).size !== employeeIds.length ||
      new Set(employeeReferences).size !== employeeReferences.length
    ) {
      throw new RangeError("Payroll run contains duplicate employees.");
    }

    return {
      formatVersion: "1.0",
      status: "shadow-export-only-not-for-submission",
      pubId: context.pubId,
      employerLegalName: first.employerLegalName,
      taxYear: first.payrollDetails.taxYear,
      period: { ...first.period },
      employees: validatedPayslips.map((payslip) => ({
        employeeId: payslip.employee.id,
        employeeReference: payslip.employee.reference,
        fullName: payslip.employee.fullName,
        jobTitle: payslip.employee.jobTitle,
        taxCode: payslip.payrollDetails.taxCode,
        taxRegion: payslip.payrollDetails.taxRegion,
        niCategory: payslip.payrollDetails.niCategory,
        hoursWorked: payslip.hoursWorked,
        grossPayPence: payslip.earnings.grossPayPence,
        taxablePayPence: payslip.earnings.taxablePayPence,
        incomeTaxPence: payslip.deductions.lines
          .filter((line) => line.description === "PAYE Income Tax")
          .reduce((total, line) => total + line.amountPence, 0),
        employeeNiPence: payslip.deductions.lines
          .filter((line) => line.description === "Employee National Insurance")
          .reduce((total, line) => total + line.amountPence, 0),
        employerNiPence: payslip.employerContributions.employerNiPence,
        employeePensionDeductionPence:
          payslip.pension.employeePayrollDeductionPence,
        employerPensionPence: payslip.employerContributions.employerPensionPence,
        netPayPence: payslip.netPayPence,
        yearToDate: {
          grossPayPence: payslip.yearToDate.grossPayPence,
          taxablePayPence: payslip.yearToDate.taxablePayPence,
          incomeTaxPence: payslip.yearToDate.incomeTaxPence,
          employeeNiPence: payslip.yearToDate.employeeNiPence,
          pensionPence: payslip.yearToDate.pensionPence,
          netPayPence: payslip.yearToDate.netPayPence,
        },
        warnings: [...payslip.warnings],
      })),
    };
  }

  exportRun(
    context: PubContext,
    payslips: PayslipModel[],
    format: PayrollExportFormat,
  ): string {
    const draft = this.createRunDraft(context, payslips);
    if (format === "json") return JSON.stringify(draft, null, 2);
    if (format === "csv") return toPayrollCsv(draft);
    throw new RangeError("Payroll export format must be JSON or CSV.");
  }

  serializeFpsXml(context: PubContext, draft: HmrcPayrollRunDraft): string {
    assertPayrollRole(context);
    assertPubContext(context, draft.pubId);
    throw new HmrcIntegrationNotConfiguredError(
      "RTI FPS XML serialization is not implemented; no submission was made.",
    );
  }

  serializeEpsXml(context: PubContext, draft: HmrcEpsDraft): string {
    assertPayrollRole(context);
    assertPubContext(context, draft.pubId);
    if (
      !Number.isInteger(draft.taxPeriodNumber) ||
      draft.taxPeriodNumber < 1 ||
      draft.taxPeriodNumber > 12
    ) {
      throw new RangeError("EPS tax period must be between 1 and 12.");
    }
    throw new HmrcIntegrationNotConfiguredError(
      "RTI EPS XML serialization is not implemented; no submission was made.",
    );
  }
}

function samePeriod(
  left: PayslipModel["period"],
  right: PayslipModel["period"],
): boolean {
  return (
    left.frequency === right.frequency &&
    left.periodNumber === right.periodNumber &&
    left.startDate === right.startDate &&
    left.endDate === right.endDate &&
    left.payDate === right.payDate
  );
}

function assertPayrollPeriod(period: PayslipModel["period"]): void {
  assertIsoDate(period.startDate, "Payroll period start");
  assertIsoDate(period.endDate, "Payroll period end");
  assertIsoDate(period.payDate, "Payroll pay date");
  const maximumPeriod =
    period.frequency === "weekly" ? 52 : period.frequency === "monthly" ? 12 : 0;
  if (
    !Number.isInteger(period.periodNumber) ||
    period.periodNumber < 1 ||
    period.periodNumber > maximumPeriod ||
    period.startDate > period.endDate ||
    period.payDate < period.endDate
  ) {
    throw new RangeError("Payroll run contains an invalid pay period.");
  }
}

function toPayrollCsv(draft: HmrcPayrollRunDraft): string {
  const headers = [
    "employee_reference",
    "period_end",
    "gross_pay_gbp",
    "income_tax_gbp",
    "employee_ni_gbp",
    "employer_ni_gbp",
    "net_pay_gbp",
  ];
  const rows = draft.employees.map((employee) => [
    employee.employeeReference,
    draft.period.endDate,
    poundsFromPence(employee.grossPayPence),
    poundsFromPence(employee.incomeTaxPence),
    poundsFromPence(employee.employeeNiPence),
    poundsFromPence(employee.employerNiPence),
    poundsFromPence(employee.netPayPence),
  ]);
  return [headers, ...rows]
    .map((row, rowIndex) =>
      row
        .map((value, columnIndex) =>
          csvCell(value, rowIndex > 0 && columnIndex === 0),
        )
        .join(","),
    )
    .join("\r\n");
}

function poundsFromPence(value: number): string {
  const sign = value < 0 ? "-" : "";
  const absolute = Math.abs(value);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, "0")}`;
}

function csvCell(value: string, textField = false): string {
  if (textField && /^[\s]*[=+\-@]/.test(value)) {
    throw new RangeError(
      "Employee references beginning with spreadsheet formula characters cannot be exported as CSV; use JSON.",
    );
  }
  return `"${value.replace(/"/g, '""')}"`;
}
