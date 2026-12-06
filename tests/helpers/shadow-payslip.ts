import type { PayslipModel } from "../../src/payroll/types.js";

export const testPubId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
export const testEmployeeId = "55555555-5555-4555-8555-555555555555";

export function createShadowPayslip(
  overrides: Partial<PayslipModel> = {},
): PayslipModel {
  const model: PayslipModel = {
    formatVersion: "1.0",
    status: "shadow-calculation-only",
    pubId: testPubId,
    employerLegalName: "Example Pub Ltd",
    employee: {
      id: testEmployeeId,
      fullName: "Test Employee",
      reference: "TEST-001",
      jobTitle: "Bar staff",
    },
    payrollDetails: {
      taxYear: "2026-27",
      taxCode: "1257L",
      taxRegion: "england",
      niCategory: "A",
    },
    period: {
      frequency: "weekly",
      periodNumber: 1,
      startDate: "2026-04-06",
      endDate: "2026-04-12",
      payDate: "2026-04-13",
    },
    hoursWorked: 10,
    holidayHoursAccrued: 0,
    earnings: {
      lines: [{ description: "Ordinary hours", hours: 10, hourlyRatePence: 1000, amountPence: 10000 }],
      grossPayPence: 10000,
      taxablePayPence: 10000,
    },
    deductions: {
      lines: [
        { description: "PAYE Income Tax", amountPence: 1000 },
        { description: "Employee National Insurance", amountPence: 500 },
      ],
      totalPence: 1500,
    },
    pension: {
      employeePayrollDeductionPence: 0,
      employeeGrossContributionPence: 0,
      reliefAtSourcePence: 0,
    },
    employerContributions: {
      employerNiPence: 1000,
      employerPensionPence: 0,
    },
    netPayPence: 8500,
    yearToDate: {
      pubId: testPubId,
      employeeId: testEmployeeId,
      grossPayPence: 10000,
      taxablePayPence: 10000,
      incomeTaxPence: 1000,
      employeeNiPence: 500,
      pensionPence: 0,
      netPayPence: 8500,
    },
    warnings: [],
  };

  return {
    ...model,
    ...overrides,
    employee: { ...model.employee, ...overrides.employee },
    payrollDetails: { ...model.payrollDetails, ...overrides.payrollDetails },
    period: { ...model.period, ...overrides.period },
    earnings: { ...model.earnings, ...overrides.earnings },
    deductions: { ...model.deductions, ...overrides.deductions },
    pension: { ...model.pension, ...overrides.pension },
    employerContributions: {
      ...model.employerContributions,
      ...overrides.employerContributions,
    },
    yearToDate: { ...model.yearToDate, ...overrides.yearToDate },
  };
}
