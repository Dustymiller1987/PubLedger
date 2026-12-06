import taxRates from "./config/uk_tax_rates_2026_27.json" with { type: "json" };
import { assertPayrollRole, assertPubContext } from "../domain/pub-context.js";
import { calculateIrregularHolidayPay, accrueIrregularHolidayHours } from "./holiday-pay.js";
import {
  assertIsoDate,
  assertPence,
  calculateHourlyPayPence,
  calculatePercentagePence,
  roundRatio,
} from "./money.js";
import { addYearToDate, buildPayslipModel } from "./payslip-model.js";
import type {
  MinimumWageCategory,
  NiCategory,
  PayFrequency,
  PayslipLine,
  PayslipModel,
  PayrollRunInput,
  StudentLoanPlan,
  TaxRegion,
} from "./types.js";

type NiThreshold =
  | "lowerEarningsLimit"
  | "primaryThreshold"
  | "secondaryThreshold"
  | "freeportUpperSecondaryThreshold"
  | "investmentZoneUpperSecondaryThreshold"
  | "upperSecondaryThreshold"
  | "upperEarningsLimit";

const periodsPerYear: Record<PayFrequency, number> = {
  weekly: 52,
  monthly: 12,
};

const minimumWageLabels: Record<MinimumWageCategory, string> = {
  age21AndOver: "age 21 and over",
  age18To20: "age 18 to 20",
  under18: "under 18",
  apprentice: "apprentice",
};

export function calculatePayrollShadow(input: PayrollRunInput): PayslipModel {
  assertPayrollRole(input.pubContext);
  validateInput(input);

  const ordinaryPayPence = calculateHourlyPayPence(
    input.ordinaryHours,
    input.ordinaryHourlyRatePence,
  );
  const overtimePayPence = calculateHourlyPayPence(
    input.overtimeHours,
    input.overtimeHourlyRatePence,
  );
  const holidayPayPence = calculateHolidayPay(input);
  const otherGrossPence = input.otherPayments.reduce(
    (sum, payment) => sum + payment.amountPence,
    0,
  );
  const grossPayPence =
    ordinaryPayPence +
    overtimePayPence +
    input.troncPence +
    holidayPayPence +
    otherGrossPence;

  const taxablePayBeforePensionPence =
    ordinaryPayPence +
    overtimePayPence +
    input.troncPence +
    holidayPayPence +
    input.otherPayments.reduce(
      (sum, payment) => sum + (payment.taxable ? payment.amountPence : 0),
      0,
    );
  const niablePayBasePence =
    ordinaryPayPence +
    overtimePayPence +
    holidayPayPence +
    (input.troncNiTreatment === "employer-involved" ? input.troncPence : 0);
  const employeeNiablePayPence =
    niablePayBasePence +
    input.otherPayments.reduce(
      (sum, payment) => sum + (payment.employeeNiable ? payment.amountPence : 0),
      0,
    );
  const employerNiablePayPence =
    niablePayBasePence +
    input.otherPayments.reduce(
      (sum, payment) => sum + (payment.employerNiable ? payment.amountPence : 0),
      0,
    );

  const pension = calculatePension(input, grossPayPence);
  const taxablePayPence = Math.max(
    0,
    taxablePayBeforePensionPence -
      (input.pension.taxTreatment === "net-pay" ? pension.employeeGrossContributionPence : 0),
  );
  const incomeTaxPence = calculateIncomeTax(input, taxablePayPence);
  const employeeNiPence = calculateNi(
    employeeNiablePayPence,
    input.niCategory,
    input.period.frequency,
    "employee",
  );
  const employerNiPence = calculateNi(
    employerNiablePayPence,
    input.niCategory,
    input.period.frequency,
    "employer",
  );
  const studentLoanDeductions = calculateStudentLoans(
    input.studentLoans.plans,
    taxablePayBeforePensionPence,
    input.period.frequency,
  );
  const otherDeductions = input.manualDeductions.map((deduction) => ({
    description: deduction.description.trim(),
    amountPence: deduction.amountPence,
  }));
  const deductionLines: PayslipLine[] = [
    { description: "PAYE Income Tax", amountPence: incomeTaxPence },
    { description: "Employee National Insurance", amountPence: employeeNiPence },
    ...(pension.employeePayrollDeductionPence > 0
      ? [{ description: "Employee pension", amountPence: pension.employeePayrollDeductionPence }]
      : []),
    ...studentLoanDeductions,
    ...otherDeductions,
  ];
  const totalDeductionsPence = deductionLines.reduce(
    (sum, deduction) => sum + deduction.amountPence,
    0,
  );
  const netPayPence = grossPayPence - totalDeductionsPence;
  if (netPayPence < 0) {
    throw new RangeError("Calculated deductions exceed gross pay.");
  }

  const earningsLines: PayslipLine[] = [
    {
      description: "Ordinary hours",
      hours: input.ordinaryHours,
      hourlyRatePence: input.ordinaryHourlyRatePence,
      amountPence: ordinaryPayPence,
    },
    ...(input.overtimeHours > 0
      ? [{
          description: "Overtime",
          hours: input.overtimeHours,
          hourlyRatePence: input.overtimeHourlyRatePence,
          amountPence: overtimePayPence,
        }]
      : []),
    ...(input.troncPence > 0
      ? [{ description: "Tronc / tips", amountPence: input.troncPence }]
      : []),
    ...(holidayPayPence > 0
      ? [{ description: "Holiday pay", amountPence: holidayPayPence }]
      : []),
    ...input.otherPayments
      .filter((payment) => payment.amountPence > 0)
      .map((payment) => ({
        description: payment.description.trim(),
        amountPence: payment.amountPence,
      })),
  ];
  const currentYtd = {
    pubId: input.pubContext.pubId,
    employeeId: input.employee.id,
    grossPayPence,
    taxablePayPence,
    incomeTaxPence,
    employeeNiPence,
    pensionPence: pension.employeeGrossContributionPence,
    netPayPence,
  };
  const warnings = buildWarnings(input, taxablePayPence);

  return buildPayslipModel({
    formatVersion: "1.0",
    status: "shadow-calculation-only",
    pubId: input.pubContext.pubId,
    employerLegalName: input.employer.legalName.trim(),
    employee: {
      id: input.employee.id,
      fullName: input.employee.fullName.trim(),
      reference: input.employee.reference.trim(),
      jobTitle: input.employee.jobTitle.trim(),
    },
    payrollDetails: {
      taxYear: taxRates.taxYear,
      taxCode: input.tax.taxCode,
      taxRegion: input.tax.region,
      niCategory: input.niCategory,
    },
    period: input.period,
    hoursWorked: input.ordinaryHours + input.overtimeHours,
    holidayHoursAccrued:
      input.workerType === "regular-hours"
        ? 0
        : accrueIrregularHolidayHours(input.ordinaryHours + input.overtimeHours),
    earnings: {
      lines: earningsLines,
      grossPayPence,
      taxablePayPence,
    },
    deductions: {
      lines: deductionLines,
      totalPence: totalDeductionsPence,
    },
    pension: {
      employeePayrollDeductionPence: pension.employeePayrollDeductionPence,
      employeeGrossContributionPence: pension.employeeGrossContributionPence,
      reliefAtSourcePence: pension.reliefAtSourcePence,
    },
    employerContributions: {
      employerNiPence,
      employerPensionPence: pension.employerContributionPence,
    },
    netPayPence,
    yearToDate: addYearToDate(input.yearToDateBeforePeriod, currentYtd),
    warnings,
  });
}

function calculateHolidayPay(input: PayrollRunInput): number {
  if (input.holidayHoursTaken === 0) {
    return input.regularHoursHolidayPayPence ?? 0;
  }

  if (input.workerType === "regular-hours") {
    if (input.regularHoursHolidayPayPence === undefined) {
      throw new RangeError("Regular-hours holiday pay must be entered as a validated amount.");
    }
    assertPence(input.regularHoursHolidayPayPence, "Regular-hours holiday pay");
    return input.regularHoursHolidayPayPence;
  }
  if (input.regularHoursHolidayPayPence !== undefined) {
    throw new RangeError("Irregular-hours holiday pay must use its 52-week pay history.");
  }
  if (!input.holidayHistory) {
    throw new RangeError("Irregular-hours holiday pay requires up to 104 weeks of history.");
  }
  if (
    input.holidayHistory.length === 0 ||
    input.holidayHistory.length > taxRates.holiday.maximumLookbackWeeks
  ) {
    throw new RangeError("Holiday history must contain between 1 and 104 calendar weeks.");
  }
  if (
    input.holidayHistory.some(
      (week) =>
        week.pubId !== input.pubContext.pubId ||
        week.employeeId !== input.employee.id,
    )
  ) {
    throw new RangeError("Holiday history must belong to this pub and employee.");
  }
  const payPeriodStart = Date.parse(`${input.period.startDate}T00:00:00Z`);
  const latestWeekEnd = Date.parse(
    `${input.holidayHistory[input.holidayHistory.length - 1].weekEnding}T00:00:00Z`,
  );
  const oldestWeekEnd = Date.parse(
    `${input.holidayHistory[0].weekEnding}T00:00:00Z`,
  );
  if (
    latestWeekEnd >= payPeriodStart ||
    payPeriodStart - oldestWeekEnd > 104 * 7 * 24 * 60 * 60 * 1000
  ) {
    throw new RangeError("Holiday history must cover only the preceding 104 calendar weeks.");
  }
  return calculateIrregularHolidayPay(input.holidayHistory, input.holidayHoursTaken)
    .holidayPayPence;
}

function calculatePension(
  input: PayrollRunInput,
  grossPayPence: number,
): {
  employeeGrossContributionPence: number;
  employeePayrollDeductionPence: number;
  employerContributionPence: number;
  reliefAtSourcePence: number;
} {
  assertPence(input.pension.pensionablePayPence, "Pensionable pay");
  if (input.pension.pensionablePayPence > grossPayPence) {
    throw new RangeError("Pensionable pay cannot exceed gross pay.");
  }
  if (!input.pension.enrolled) {
    return {
      employeeGrossContributionPence: 0,
      employeePayrollDeductionPence: 0,
      employerContributionPence: 0,
      reliefAtSourcePence: 0,
    };
  }

  const employeeRate = input.pension.employeeRateBasisPoints ?? 500;
  const employerRate = input.pension.employerRateBasisPoints ?? 300;
  if (
    employeeRate < taxRates.automaticEnrolment.minimumEmployeeRateBasisPoints ||
    employerRate < taxRates.automaticEnrolment.minimumEmployerRateBasisPoints ||
    employeeRate + employerRate < taxRates.automaticEnrolment.minimumTotalRateBasisPoints
  ) {
    throw new RangeError("Enrolled pension contribution rates are below the configured minimum.");
  }

  const lower = taxRates.automaticEnrolment.qualifyingEarningsLowerPence[
    input.period.frequency
  ];
  const upper = taxRates.automaticEnrolment.qualifyingEarningsUpperPence[
    input.period.frequency
  ];
  const qualifyingEarnings = Math.max(
    0,
    Math.min(input.pension.pensionablePayPence, upper) - lower,
  );
  const employeeGrossContributionPence = calculatePercentagePence(
    qualifyingEarnings,
    employeeRate,
  );
  const employerContributionPence = calculatePercentagePence(
    qualifyingEarnings,
    employerRate,
  );
  const reliefAtSourcePence =
    input.pension.taxTreatment === "relief-at-source"
      ? calculatePercentagePence(employeeGrossContributionPence, 2000)
      : 0;

  return {
    employeeGrossContributionPence,
    employeePayrollDeductionPence: employeeGrossContributionPence - reliefAtSourcePence,
    employerContributionPence,
    reliefAtSourcePence,
  };
}

function calculateIncomeTax(input: PayrollRunInput, taxablePayPence: number): number {
  const personalAllowancePence = parseTaxCode(input.tax.taxCode, input.tax.region);
  const frequency = input.period.frequency;
  const annualPeriods = periodsPerYear[frequency];
  const elapsedPeriods =
    input.tax.basis === "cumulative" ? input.period.periodNumber : 1;
  const taxablePayToDatePence =
    input.tax.basis === "cumulative"
      ? input.yearToDateBeforePeriod.taxablePayPence + taxablePayPence
      : taxablePayPence;
  const allowanceToDatePence = roundRatio(
    personalAllowancePence * elapsedPeriods,
    annualPeriods * 100,
  ) * 100;
  const taxableIncomeToDatePence = Math.max(0, taxablePayToDatePence - allowanceToDatePence);
  const bands =
    input.tax.region === "scotland"
      ? taxRates.incomeTax.bandsByRegion.scotland
      : taxRates.incomeTax.bandsByRegion.restOfUk;
  const liabilityToDate = calculateTaxAcrossBands(
    taxableIncomeToDatePence,
    bands,
    elapsedPeriods,
    annualPeriods,
  );

  if (input.tax.basis === "non-cumulative") {
    return liabilityToDate;
  }
  return liabilityToDate - input.yearToDateBeforePeriod.incomeTaxPence;
}

function calculateTaxAcrossBands(
  taxableIncomePence: number,
  bands: { widthPence: number | null; rateBasisPoints: number }[],
  elapsedPeriods: number,
  annualPeriods: number,
): number {
  let remaining = taxableIncomePence;
  let taxPence = 0;
  for (const band of bands) {
    if (remaining <= 0) {
      break;
    }
    const scaledWidth =
      band.widthPence === null
        ? null
        : roundRatio(
            band.widthPence * elapsedPeriods,
            annualPeriods * 100,
          ) * 100;
    const incomeInBand =
      scaledWidth === null ? remaining : Math.min(remaining, scaledWidth);
    taxPence += calculatePercentagePence(incomeInBand, band.rateBasisPoints);
    remaining -= incomeInBand;
  }
  return taxPence;
}

function calculateNi(
  payPence: number,
  category: NiCategory,
  frequency: PayFrequency,
  contribution: "employee" | "employer",
): number {
  const categoryConfig = taxRates.nationalInsurance.categories[category];
  const thresholds = taxRates.nationalInsurance.thresholdsPence[frequency];
  if (contribution === "employer") {
    const threshold = thresholds[categoryConfig.employerThreshold as NiThreshold];
    return calculatePercentagePence(
      Math.max(0, payPence - threshold),
      taxRates.nationalInsurance.employerRateBasisPoints,
    );
  }

  return categoryConfig.employeeBands.reduce((sum, band) => {
    const lower = thresholds[band.from as NiThreshold];
    const upper = band.to ? thresholds[band.to as NiThreshold] : payPence;
    const amountInBand = Math.max(0, Math.min(payPence, upper) - lower);
    return sum + calculatePercentagePence(amountInBand, band.rateBasisPoints);
  }, 0);
}

function calculateStudentLoans(
  plans: StudentLoanPlan[],
  earningsPence: number,
  frequency: PayFrequency,
): PayslipLine[] {
  const undergraduatePlans = plans.filter((plan) => plan !== "postgraduate");
  if (
    undergraduatePlans.length > 1 ||
    new Set(plans).size !== plans.length
  ) {
    throw new RangeError(
      "Only one undergraduate student loan plan and one postgraduate plan are supported per run.",
    );
  }

  return plans.map((plan) => {
    const thresholds = taxRates.studentLoans.plans[plan];
    const threshold =
      frequency === "weekly"
        ? thresholds.weeklyThresholdPence
        : thresholds.monthlyThresholdPence;
    const excessPence = Math.max(0, earningsPence - threshold);
    const amountPence =
      Math.floor((excessPence * thresholds.rateBasisPoints) / 1000000) * 100;
    const label = plan === "postgraduate" ? "Postgraduate loan" : `Student loan ${plan}`;
    return { description: label, amountPence };
  });
}

function parseTaxCode(taxCode: string, region: TaxRegion): number {
  const normalized = taxCode.replace(/\s+/g, "").toUpperCase();
  const code = normalized.match(/^([SC]?)(\d{1,4})L$/) ?? normalized.match(/^([SC]?)(0)T$/);
  if (!code) {
    throw new RangeError(
      "Unsupported tax code. This shadow engine accepts standard numeric L codes and 0T only.",
    );
  }
  if ((code[1] === "S" && region !== "scotland") || (code[1] === "C" && region !== "wales")) {
    throw new RangeError("The tax-code prefix does not match the employee's tax region.");
  }
  return code[2] === "0" ? 0 : Number(code[2]) * 1000;
}

function buildWarnings(input: PayrollRunInput, currentTaxablePayPence: number): string[] {
  const warnings = [
    "Shadow-mode estimate only. Keep the approved payroll system as the system of record.",
    "Not HMRC-approved payroll software; independently verify every result before acting on it.",
    "PAYE rounding and period rules have not been independently certified against HMRC payroll tables; penny parity is not established.",
    "Director NIC, statutory payments, salary sacrifice, tax-code adjustments beyond standard L/0T, and multiple undergraduate loan plans are not modelled.",
    "Auto-enrolment eligibility and scheme-specific pensionable earnings must be verified; contribution calculations use the supplied enrolment status and qualifying-earnings basis.",
    "The minimum-wage check is a basic hourly screen, not a full reference-period or deductions assessment.",
    "Confirm that the statutory 12.07% accrual method applies to the worker and leave year before relying on it.",
  ];
  const elapsed = input.period.periodNumber;
  const annualPeriods = periodsPerYear[input.period.frequency];
  const estimatedAnnualPay =
    ((input.yearToDateBeforePeriod.taxablePayPence + currentTaxablePayPence) *
      annualPeriods) /
    elapsed;
  if (
    estimatedAnnualPay > taxRates.incomeTax.personalAllowanceTaperStartsPence &&
    parseTaxCode(input.tax.taxCode, input.tax.region) > 0
  ) {
    warnings.push(
      "Personal Allowance taper is not calculated. Use and verify the current HMRC-issued tax code.",
    );
  }
  return warnings;
}

function validateInput(input: PayrollRunInput): void {
  const requiredText = [
    input.employer.legalName,
    input.employee.fullName,
    input.employee.reference,
    input.period.startDate,
    input.period.endDate,
    input.period.payDate,
  ];
  if (requiredText.some((value) => !value.trim())) {
    throw new RangeError("Employer, employee, reference and pay-period details are required.");
  }
  assertIsoDate(input.period.startDate, "Period start");
  assertIsoDate(input.period.endDate, "Period end");
  assertIsoDate(input.period.payDate, "Pay date");
  if (
    input.period.payDate < taxRates.effectiveFrom ||
    input.period.payDate > taxRates.effectiveTo
  ) {
    throw new RangeError(`Pay date is outside tax year ${taxRates.taxYear}.`);
  }
  if (
    input.period.startDate > input.period.endDate ||
    input.period.payDate < input.period.endDate
  ) {
    throw new RangeError("Pay date must be on or after the end of the pay period.");
  }
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      input.employee.id,
    )
  ) {
    throw new RangeError("A valid employee ID is required for a payroll calculation.");
  }
  assertPubContext(input.pubContext, input.employee.pubId);
  if (
    input.yearToDateBeforePeriod.pubId !== input.pubContext.pubId ||
    input.yearToDateBeforePeriod.employeeId !== input.employee.id
  ) {
    throw new RangeError("Year-to-date values must belong to this pub and employee.");
  }
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      input.pubContext.pubId,
    )
  ) {
    throw new RangeError("A valid pub ID is required for a payroll calculation.");
  }
  assertPubContext(input.pubContext, input.employer.pubId);

  const maximumPeriod = periodsPerYear[input.period.frequency];
  if (
    !Number.isInteger(input.period.periodNumber) ||
    input.period.periodNumber < 1 ||
    input.period.periodNumber > maximumPeriod
  ) {
    throw new RangeError(`Period number must be between 1 and ${maximumPeriod}.`);
  }
  if (
    !Number.isFinite(input.ordinaryHours) ||
    input.ordinaryHours < 0 ||
    !Number.isFinite(input.overtimeHours) ||
    input.overtimeHours < 0 ||
    !Number.isFinite(input.holidayHoursTaken) ||
    input.holidayHoursTaken < 0
  ) {
    throw new RangeError("Hours must be finite and non-negative.");
  }
  if (input.regularHoursHolidayPayPence !== undefined) {
    assertPence(input.regularHoursHolidayPayPence, "Regular-hours holiday pay");
  }
  if (
    input.holidayHoursTaken === 0 &&
    (input.regularHoursHolidayPayPence ?? 0) !== 0
  ) {
    throw new RangeError("Holiday pay cannot be entered without holiday hours taken.");
  }

  const amountsToValidate: [string, number][] = [
    ["ordinary hourly rate", input.ordinaryHourlyRatePence],
    ["overtime hourly rate", input.overtimeHourlyRatePence],
    ["tronc", input.troncPence],
    ["pensionable pay", input.pension.pensionablePayPence],
    ["YTD gross pay", input.yearToDateBeforePeriod.grossPayPence],
    ["YTD taxable pay", input.yearToDateBeforePeriod.taxablePayPence],
    ["YTD tax", input.yearToDateBeforePeriod.incomeTaxPence],
    ["YTD employee NI", input.yearToDateBeforePeriod.employeeNiPence],
    ["YTD pension", input.yearToDateBeforePeriod.pensionPence],
    ["YTD net pay", input.yearToDateBeforePeriod.netPayPence],
  ];
  amountsToValidate.forEach(([label, amount]) => assertPence(amount, label));
  assertPayrollDataScope(input, input.pension, "Pension record");
  assertPayrollDataScope(input, input.studentLoans, "Student-loan record");

  input.otherPayments.forEach((payment) => {
    assertPayrollDataScope(input, payment, "Additional payment");
    if (!payment.description.trim()) {
      throw new RangeError("Every additional payment needs a description.");
    }
    assertPence(payment.amountPence, "Additional payment");
  });
  input.manualDeductions.forEach((deduction) => {
    assertPayrollDataScope(input, deduction, "Manual deduction");
    if (!deduction.description.trim()) {
      throw new RangeError("Every manual deduction needs a description.");
    }
    assertPence(deduction.amountPence, "Manual deduction");
  });
  input.studentLoans.plans.forEach((plan) => {
    if (!(plan in taxRates.studentLoans.plans)) {
      throw new RangeError(`Unsupported student loan plan: ${plan}.`);
    }
  });
  if (!(input.niCategory in taxRates.nationalInsurance.categories)) {
    throw new RangeError("Unsupported National Insurance category.");
  }
  if (!(input.minimumWageCategory in taxRates.minimumWagePencePerHour)) {
    throw new RangeError("Unsupported National Minimum Wage category.");
  }

  const minimumWagePay =
    calculateHourlyPayPence(input.ordinaryHours, input.ordinaryHourlyRatePence) +
    calculateHourlyPayPence(input.overtimeHours, input.overtimeHourlyRatePence) +
    input.otherPayments.reduce(
      (sum, payment) =>
        sum + (payment.countsTowardsMinimumWage ? payment.amountPence : 0),
      0,
    );
  const hoursWorked = input.ordinaryHours + input.overtimeHours;
  if (
    hoursWorked > 0 &&
    minimumWagePay / hoursWorked <
      taxRates.minimumWagePencePerHour[input.minimumWageCategory]
  ) {
    const requiredRate =
      taxRates.minimumWagePencePerHour[input.minimumWageCategory] / 100;
    throw new RangeError(
      `The supplied pay is below the ${minimumWageLabels[input.minimumWageCategory]} National Minimum Wage rate of £${requiredRate.toFixed(2)} per hour. Tips are not counted.`,
    );
  }
}

function assertPayrollDataScope(
  input: PayrollRunInput,
  record: { pubId: string; employeeId: string },
  label: string,
): void {
  if (
    record.pubId !== input.pubContext.pubId ||
    record.employeeId !== input.employee.id
  ) {
    throw new RangeError(`${label} must belong to this pub and employee.`);
  }
}
