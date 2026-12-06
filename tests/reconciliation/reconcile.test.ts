import { describe, expect, it } from "vitest";
import { parsePayrollCsv, parseVatCsv } from "../../src/reconciliation/csv-import.js";
import {
  reconcilePayroll,
  reconcilePayrollRows,
  reconcileVat,
} from "../../src/reconciliation/reconcile.js";
import type { VatReturnFigures } from "../../src/vat/types.js";
import { createShadowPayslip, testPubId } from "../helpers/shadow-payslip.js";

const payrollContext = {
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  pubId: testPubId,
  role: "payroll" as const,
};
const financeContext = { ...payrollContext, role: "finance" as const };

describe("parallel reconciliation", () => {
  it("flags a one-penny payroll variance and explains the comparison", () => {
    const source = parsePayrollCsv(
      "Employee Reference,Period End,Gross Pay,Income Tax,Employee NI,Employer NI,Net Pay\n" +
        "TEST-001,2026-04-12,100.00,10.01,5.00,10.00,85.00",
      testPubId,
    );
    const report = reconcilePayroll(payrollContext, source, [createShadowPayslip()]);
    const row = report.rows[0];

    expect(report.kind).toBe("payroll");
    expect(report.status).toBe("variance");
    expect(row.status).toBe("variance");
    expect(row.metrics.incomeTaxPence.variancePence).toBe(-1);
    expect(row.metrics.incomeTaxPence.reason).toContain("Check the source column mapping");
    expect(report.totals.incomeTaxPence.variancePence).toBe(-1);
  });

  it("reports missing calculated rows instead of silently dropping unmatched imports", () => {
    const source = parsePayrollCsv(
      "Employee Reference,Period End,Gross Pay,Income Tax,Employee NI,Employer NI,Net Pay\n" +
        "UNMATCHED,2026-04-12,100.00,10.00,5.00,10.00,85.00",
      testPubId,
    );
    const report = reconcilePayroll(payrollContext, source, [createShadowPayslip()]);

    expect(report.status).toBe("variance");
    expect(report.rows.map((row) => row.status).sort()).toEqual([
      "missing-shadow",
      "missing-source",
    ]);
  });

  it("reconciles an imported shadow payroll export against the approved-tool CSV", () => {
    const source = parsePayrollCsv(
      "Employee Reference,Period End,Gross Pay,Income Tax,Employee NI,Employer NI,Net Pay\n" +
        "TEST-001,2026-04-12,100.00,10.00,5.00,10.00,85.00",
      testPubId,
    );
    const shadow = parsePayrollCsv(
      "employee_reference,period_end,gross_pay_gbp,income_tax_gbp,employee_ni_gbp,employer_ni_gbp,net_pay_gbp\n" +
        "TEST-001,2026-04-12,100.00,10.00,5.00,10.00,85.01",
      testPubId,
    );

    const report = reconcilePayrollRows(payrollContext, source, shadow);

    expect(report.status).toBe("variance");
    expect(report.rows[0].metrics.netPayPence.variancePence).toBe(1);
  });

  it("compares VAT boxes one by one to the penny", () => {
    const header = ["Period End", ...Array.from({ length: 9 }, (_, i) => `Box ${i + 1}`)];
    const source = parseVatCsv(
      `${header.join(",")}\n2026-06-30,10,20,30,4,26,500,200,0,0`,
      testPubId,
    );
    const figures: VatReturnFigures = {
      pubId: testPubId,
      periodEnd: "2026-06-30",
      boxes: {
        box1: 1000,
        box2: 2000,
        box3: 3000,
        box4: 400,
        box5: 2601,
        box6: 50000,
        box7: 20000,
        box8: 0,
        box9: 0,
      },
    };
    const report = reconcileVat(financeContext, source, [figures]);

    expect(report.status).toBe("variance");
    expect(report.rows[0].metrics.box5.variancePence).toBe(1);
    expect(report.rows[0].metrics.box1.reason).toBe("Matches to the penny.");
  });

  it("prevents payroll and VAT comparisons from crossing pub scope", () => {
    const source = parsePayrollCsv(
      "Employee Reference,Period End,Gross Pay,Income Tax,Employee NI,Employer NI,Net Pay\n" +
        "TEST-001,2026-04-12,100.00,10.00,5.00,10.00,85.00",
      testPubId,
    );
    expect(() =>
      reconcilePayroll({ ...payrollContext, pubId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" }, source, [
        createShadowPayslip(),
      ]),
    ).toThrow("different pub");
    expect(() =>
      reconcileVat({ ...financeContext, role: "member" }, [], []),
    ).toThrow("Finance access");
  });
});
