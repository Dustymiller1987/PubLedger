import type { PubContext } from "../domain/pub-context.js";
import type { HolidayWeek } from "./holiday-pay.js";

export type PayFrequency = "weekly" | "monthly";
export type TaxRegion = "england" | "wales" | "northern-ireland" | "scotland";
export type TaxBasis = "cumulative" | "non-cumulative";
export type TroncNiTreatment = "qualifying-tronc" | "employer-involved";
export type PensionTaxTreatment = "net-pay" | "relief-at-source";
export type WorkerType = "regular-hours" | "irregular-hours" | "part-year";
export type MinimumWageCategory = "age21AndOver" | "age18To20" | "under18" | "apprentice";
export type StudentLoanPlan = "plan1" | "plan2" | "plan4" | "plan5" | "postgraduate";

export type NiCategory =
  | "A"
  | "B"
  | "C"
  | "D"
  | "E"
  | "F"
  | "H"
  | "I"
  | "J"
  | "K"
  | "L"
  | "M"
  | "N"
  | "S"
  | "V"
  | "Z";

export interface PayPeriodInput {
  frequency: PayFrequency;
  periodNumber: number;
  startDate: string;
  endDate: string;
  payDate: string;
}

export interface OtherPaymentInput {
  pubId: string;
  employeeId: string;
  description: string;
  amountPence: number;
  taxable: boolean;
  employeeNiable: boolean;
  employerNiable: boolean;
  countsTowardsMinimumWage: boolean;
}

export interface ManualDeductionInput {
  pubId: string;
  employeeId: string;
  description: string;
  amountPence: number;
}

export interface PensionInput {
  pubId: string;
  employeeId: string;
  enrolled: boolean;
  pensionablePayPence: number;
  taxTreatment: PensionTaxTreatment;
  employeeRateBasisPoints?: number;
  employerRateBasisPoints?: number;
}

export interface YearToDateInput {
  pubId: string;
  employeeId: string;
  grossPayPence: number;
  taxablePayPence: number;
  incomeTaxPence: number;
  employeeNiPence: number;
  pensionPence: number;
  netPayPence: number;
}

export interface PayrollRunInput {
  pubContext: PubContext;
  employer: {
    pubId: string;
    legalName: string;
  };
  employee: {
    id: string;
    pubId: string;
    fullName: string;
    reference: string;
    jobTitle: string;
  };
  period: PayPeriodInput;
  workerType: WorkerType;
  minimumWageCategory: MinimumWageCategory;
  ordinaryHours: number;
  ordinaryHourlyRatePence: number;
  overtimeHours: number;
  overtimeHourlyRatePence: number;
  troncPence: number;
  troncNiTreatment: TroncNiTreatment;
  holidayHoursTaken: number;
  regularHoursHolidayPayPence?: number;
  holidayHistory?: HolidayWeek[];
  otherPayments: OtherPaymentInput[];
  manualDeductions: ManualDeductionInput[];
  tax: {
    region: TaxRegion;
    taxCode: string;
    basis: TaxBasis;
  };
  niCategory: NiCategory;
  pension: PensionInput;
  studentLoans: {
    pubId: string;
    employeeId: string;
    plans: StudentLoanPlan[];
  };
  yearToDateBeforePeriod: YearToDateInput;
}

export interface PayslipLine {
  description: string;
  amountPence: number;
  hours?: number;
  hourlyRatePence?: number;
}

export interface PayslipModel {
  formatVersion: "1.0";
  status: "shadow-calculation-only";
  pubId: string;
  employerLegalName: string;
  employee: {
    id: string;
    fullName: string;
    reference: string;
    jobTitle: string;
  };
  payrollDetails: {
    taxYear: string;
    taxCode: string;
    taxRegion: TaxRegion;
    niCategory: NiCategory;
  };
  period: PayPeriodInput;
  hoursWorked: number;
  holidayHoursAccrued: number;
  earnings: {
    lines: PayslipLine[];
    grossPayPence: number;
    taxablePayPence: number;
  };
  deductions: {
    lines: PayslipLine[];
    totalPence: number;
  };
  pension: {
    employeePayrollDeductionPence: number;
    employeeGrossContributionPence: number;
    reliefAtSourcePence: number;
  };
  employerContributions: {
    employerNiPence: number;
    employerPensionPence: number;
  };
  netPayPence: number;
  yearToDate: YearToDateInput;
  warnings: string[];
}
