import { describe, expect, it } from "vitest";
import { calculatePayrollShadow } from "../../src/payroll/engine.js";
import type { PayrollRunInput } from "../../src/payroll/types.js";

const baseInput: PayrollRunInput = {
  pubContext: {
    userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    pubId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    role: "payroll",
  },
  employer: {
    pubId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    legalName: "Example Pub Ltd",
  },
  employee: {
    id: "55555555-5555-4555-8555-555555555555",
    pubId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    fullName: "Test Employee",
    reference: "TEST-001",
    jobTitle: "Bar staff",
  },
  period: {
    frequency: "weekly",
    periodNumber: 1,
    startDate: "2026-04-06",
    endDate: "2026-04-12",
    payDate: "2026-04-13",
  },
  workerType: "regular-hours",
  minimumWageCategory: "age21AndOver",
  ordinaryHours: 20,
  ordinaryHourlyRatePence: 1271,
  overtimeHours: 0,
  overtimeHourlyRatePence: 0,
  troncPence: 0,
  troncNiTreatment: "qualifying-tronc",
  holidayHoursTaken: 0,
  otherPayments: [],
  manualDeductions: [],
  tax: {
    region: "england",
    taxCode: "1257L",
    basis: "cumulative",
  },
  niCategory: "A",
  pension: {
    pubId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    employeeId: "55555555-5555-4555-8555-555555555555",
    enrolled: false,
    pensionablePayPence: 0,
    taxTreatment: "net-pay",
  },
  studentLoans: {
    pubId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    employeeId: "55555555-5555-4555-8555-555555555555",
    plans: [],
  },
  yearToDateBeforePeriod: {
    pubId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    employeeId: "55555555-5555-4555-8555-555555555555",
    grossPayPence: 0,
    taxablePayPence: 0,
    incomeTaxPence: 0,
    employeeNiPence: 0,
    pensionPence: 0,
    netPayPence: 0,
  },
};

describe("shadow payroll calculations", () => {
  it("includes variable hours and reconciles ordinary PAYE and NI", () => {
    const result = calculatePayrollShadow(baseInput);

    expect(result.pubId).toBe(baseInput.pubContext.pubId);
    expect(result.hoursWorked).toBe(20);
    expect(result.earnings.grossPayPence).toBe(25420);
    expect(result.earnings.taxablePayPence).toBe(25420);
    expect(result.deductions.lines.find((line) => line.description === "PAYE Income Tax")?.amountPence).toBe(244);
    expect(
      result.deductions.lines.find((line) => line.description === "Employee National Insurance")
        ?.amountPence,
    ).toBe(98);
    expect(result.netPayPence).toBe(25078);
    expect(result.status).toBe("shadow-calculation-only");
  });

  it("does not count tronc towards the minimum wage", () => {
    expect(() =>
      calculatePayrollShadow({
        ...baseInput,
        ordinaryHourlyRatePence: 1100,
        troncPence: 10000,
      }),
    ).toThrow("below the age 21 and over National Minimum Wage");
  });

  it("applies the tronc NI treatment explicitly", () => {
    const common = {
      ...baseInput,
      ordinaryHours: 20,
      ordinaryHourlyRatePence: 2000,
      troncPence: 10000,
    };
    const qualifyingTronc = calculatePayrollShadow({
      ...common,
      troncNiTreatment: "qualifying-tronc",
    });
    const employerInvolved = calculatePayrollShadow({
      ...common,
      troncNiTreatment: "employer-involved",
    });

    const employeeNi = (payslip: typeof qualifyingTronc) =>
      payslip.deductions.lines.find(
        (line) => line.description === "Employee National Insurance",
      )?.amountPence;
    expect(employeeNi(qualifyingTronc)).toBe(1264);
    expect(employeeNi(employerInvolved)).toBe(2064);
  });

  it("calculates Scotland bands and rejects region-mismatched codes", () => {
    const result = calculatePayrollShadow({
      ...baseInput,
      period: { ...baseInput.period, frequency: "monthly", periodNumber: 1 },
      ordinaryHours: 160,
      ordinaryHourlyRatePence: 1271,
      tax: { region: "scotland", taxCode: "S1257L", basis: "cumulative" },
      pension: { ...baseInput.pension, pensionablePayPence: 200000 },
    });
    expect(
      result.deductions.lines.find((line) => line.description === "PAYE Income Tax")?.amountPence,
    ).toBe(19381);

    expect(() =>
      calculatePayrollShadow({
        ...baseInput,
        tax: { region: "england", taxCode: "S1257L", basis: "cumulative" },
      }),
    ).toThrow("does not match");
  });

  it("applies a zero allowance for a non-cumulative 0T code", () => {
    const result = calculatePayrollShadow({
      ...baseInput,
      ordinaryHours: 20,
      ordinaryHourlyRatePence: 2000,
      tax: { region: "england", taxCode: "0T", basis: "non-cumulative" },
    });

    expect(
      result.deductions.lines.find((line) => line.description === "PAYE Income Tax")?.amountPence,
    ).toBe(8000);
  });

  it("calculates minimum auto-enrolment pension contributions", () => {
    const result = calculatePayrollShadow({
      ...baseInput,
      period: { ...baseInput.period, frequency: "monthly", periodNumber: 1 },
      ordinaryHours: 160,
      ordinaryHourlyRatePence: 1875,
      pension: {
        pubId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        employeeId: "55555555-5555-4555-8555-555555555555",
        enrolled: true,
        pensionablePayPence: 300000,
        taxTreatment: "relief-at-source",
      },
    });

    expect(result.pension.employeePayrollDeductionPence).toBe(3680);
    expect(result.pension.employeeGrossContributionPence).toBe(4600);
    expect(result.pension.reliefAtSourcePence).toBe(920);
    expect(result.employerContributions.employerPensionPence).toBe(2760);
  });

  it("uses the Investment Zone upper secondary threshold for category K employer NI", () => {
    const result = calculatePayrollShadow({
      ...baseInput,
      period: { ...baseInput.period, frequency: "monthly", periodNumber: 1 },
      ordinaryHours: 160,
      ordinaryHourlyRatePence: 1875,
      niCategory: "K",
    });

    expect(
      result.deductions.lines.find(
        (line) => line.description === "Employee National Insurance",
      )?.amountPence,
    ).toBe(0);
    expect(result.employerContributions.employerNiPence).toBe(13755);
  });

  it("rounds student loan deductions down to whole pounds", () => {
    const result = calculatePayrollShadow({
      ...baseInput,
      ordinaryHours: 40,
      ordinaryHourlyRatePence: 1500,
      studentLoans: { ...baseInput.studentLoans, plans: ["plan1"] },
    });
    expect(
      result.deductions.lines.find((line) => line.description === "Student loan plan1")
        ?.amountPence,
    ).toBe(700);
  });

  it("does not round a sub-pound loan repayment up to a pound", () => {
    const result = calculatePayrollShadow({
      ...baseInput,
      ordinaryHours: 40,
      ordinaryHourlyRatePence: 1321,
      studentLoans: { ...baseInput.studentLoans, plans: ["plan1"] },
    });

    expect(
      result.deductions.lines.find((line) => line.description === "Student loan plan1")
        ?.amountPence,
    ).toBe(0);
  });

  it("calculates irregular-hours holiday pay from paid-week history", () => {
    const result = calculatePayrollShadow({
      ...baseInput,
      workerType: "irregular-hours",
      ordinaryHours: 30,
      ordinaryHourlyRatePence: 1500,
      holidayHoursTaken: 2,
      holidayHistory: [{
        pubId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        employeeId: "55555555-5555-4555-8555-555555555555",
        weekEnding: "2026-04-05",
        paidWeek: true,
        grossPayPence: 30000,
        hoursWorked: 20,
      }],
    });

    expect(result.holidayHoursAccrued).toBe(4);
    expect(result.earnings.lines.find((line) => line.description === "Holiday pay")?.amountPence).toBe(3000);
  });

  it("rejects a user without payroll access", () => {
    expect(() =>
      calculatePayrollShadow({
        ...baseInput,
        pubContext: { ...baseInput.pubContext, role: "finance" },
      }),
    ).toThrow("Payroll access is required");
  });

  it("rejects employee and YTD data from another pub", () => {
    expect(() =>
      calculatePayrollShadow({
        ...baseInput,
        employer: { ...baseInput.employer, pubId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" },
      }),
    ).toThrow("different pub");
    expect(() =>
      calculatePayrollShadow({
        ...baseInput,
        employee: { ...baseInput.employee, pubId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" },
      }),
    ).toThrow("different pub");
    expect(() =>
      calculatePayrollShadow({
        ...baseInput,
        yearToDateBeforePeriod: {
          ...baseInput.yearToDateBeforePeriod,
          pubId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        },
      }),
    ).toThrow("Year-to-date values must belong");
  });

  it("rejects pension and loan records from another pub", () => {
    const otherPub = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    expect(() =>
      calculatePayrollShadow({
        ...baseInput,
        pension: { ...baseInput.pension, pubId: otherPub },
      }),
    ).toThrow("Pension record must belong");
    expect(() =>
      calculatePayrollShadow({
        ...baseInput,
        studentLoans: { ...baseInput.studentLoans, pubId: otherPub },
      }),
    ).toThrow("Student-loan record must belong");
  });

  it("rejects unsupported tax and student-loan cases", () => {
    expect(() =>
      calculatePayrollShadow({
        ...baseInput,
        tax: { ...baseInput.tax, taxCode: "BR" },
      }),
    ).toThrow("Unsupported tax code");
    expect(() =>
      calculatePayrollShadow({
        ...baseInput,
        studentLoans: { ...baseInput.studentLoans, plans: ["plan1", "plan2"] },
      }),
    ).toThrow("Only one undergraduate");
  });
});
