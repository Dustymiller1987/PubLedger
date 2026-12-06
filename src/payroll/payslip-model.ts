import { assertPence } from "./money.js";
import type { PayslipModel, PayslipLine, YearToDateInput } from "./types.js";

export function buildPayslipModel(model: PayslipModel): PayslipModel {
  const amounts = [
    model.earnings.grossPayPence,
    model.earnings.taxablePayPence,
    model.deductions.totalPence,
    model.pension.employeePayrollDeductionPence,
    model.pension.employeeGrossContributionPence,
    model.pension.reliefAtSourcePence,
    model.employerContributions.employerNiPence,
    model.employerContributions.employerPensionPence,
    model.netPayPence,
    model.yearToDate.grossPayPence,
    model.yearToDate.taxablePayPence,
    model.yearToDate.incomeTaxPence,
    model.yearToDate.employeeNiPence,
    model.yearToDate.pensionPence,
    model.yearToDate.netPayPence,
  ];
  amounts.forEach((amount, index) => {
    if (index === 2) {
      if (!Number.isSafeInteger(amount)) {
        throw new RangeError("Payslip deduction total must be integer pence.");
      }
    } else {
      assertPence(amount, "Payslip amount");
    }
  });

  if (
    model.earnings.lines.reduce((sum, line) => sum + line.amountPence, 0) !==
      model.earnings.grossPayPence ||
    model.deductions.lines.reduce((sum, line) => sum + line.amountPence, 0) !==
      model.deductions.totalPence ||
    model.netPayPence !== model.earnings.grossPayPence - model.deductions.totalPence ||
    model.earnings.taxablePayPence > model.earnings.grossPayPence ||
    model.yearToDate.pubId !== model.pubId ||
    model.yearToDate.employeeId !== model.employee.id ||
    model.hoursWorked < 0 ||
    model.holidayHoursAccrued < 0
  ) {
    throw new RangeError("Payslip totals do not reconcile.");
  }

  validateLines(model.earnings.lines, false);
  validateLines(model.deductions.lines, true);
  return model;
}

function validateLines(lines: PayslipLine[], allowNegative: boolean): void {
  for (const line of lines) {
    if (!line.description.trim() || !Number.isSafeInteger(line.amountPence)) {
      throw new RangeError("Payslip lines must have a description and integer pence amount.");
    }
    if (!allowNegative && line.amountPence < 0) {
      throw new RangeError("Earnings lines cannot be negative.");
    }
    if (line.hours !== undefined && (!Number.isFinite(line.hours) || line.hours < 0)) {
      throw new RangeError("Payslip hours must be finite and non-negative.");
    }
    if (
      line.hourlyRatePence !== undefined &&
      (!Number.isSafeInteger(line.hourlyRatePence) || line.hourlyRatePence < 0)
    ) {
      throw new RangeError("Payslip hourly rates must be non-negative integer pence.");
    }
  }
}

export function addYearToDate(
  previous: YearToDateInput,
  current: YearToDateInput,
): YearToDateInput {
  if (previous.pubId !== current.pubId || previous.employeeId !== current.employeeId) {
    throw new RangeError("Year-to-date values cannot be combined across pubs or employees.");
  }
  return {
    pubId: previous.pubId,
    employeeId: previous.employeeId,
    grossPayPence: previous.grossPayPence + current.grossPayPence,
    taxablePayPence: previous.taxablePayPence + current.taxablePayPence,
    incomeTaxPence: Math.max(0, previous.incomeTaxPence + current.incomeTaxPence),
    employeeNiPence: previous.employeeNiPence + current.employeeNiPence,
    pensionPence: previous.pensionPence + current.pensionPence,
    netPayPence: previous.netPayPence + current.netPayPence,
  };
}
