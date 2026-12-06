import { describe, expect, it } from "vitest";
import { parsePayrollCsv, parseVatCsv } from "../../src/reconciliation/csv-import.js";
import { testPubId } from "../helpers/shadow-payslip.js";

describe("CSV reconciliation imports", () => {
  it("parses quoted payroll exports and exact GBP pence", () => {
    const csv = [
      "\uFEFFEmployee Reference,Period End,Gross Pay,Income Tax,Employee NI,Employer NI,Net Pay",
      '"TEST,001",2026-04-12,"£1,234.56",£100.01,£42.50,£80.00,"£1,092.05"',
    ].join("\r\n");

    expect(parsePayrollCsv(csv, testPubId)).toEqual([
      {
        pubId: testPubId,
        employeeReference: "TEST,001",
        periodEnd: "2026-04-12",
        amounts: {
          grossPayPence: 123456,
          incomeTaxPence: 10001,
          employeeNiPence: 4250,
          employerNiPence: 8000,
          netPayPence: 109205,
        },
      },
    ]);
  });

  it("parses all VAT boxes, including negative values in accounting notation", () => {
    const headers = ["Period End", ...Array.from({ length: 9 }, (_, i) => `Box ${i + 1}`)];
    const amounts = ["1.00", "2.00", "3.00", "(0.04)", "4.96", "100.00", "40.00", "0.00", "0.00"];
    const row = ["2026-06-30", ...amounts];

    expect(parseVatCsv(`${headers.join(",")}\n${row.join(",")}`, testPubId)[0]).toEqual({
      pubId: testPubId,
      periodEnd: "2026-06-30",
      boxes: {
        box1: 100,
        box2: 200,
        box3: 300,
        box4: -4,
        box5: 496,
        box6: 10000,
        box7: 4000,
        box8: 0,
        box9: 0,
      },
    });
  });

  it("rejects ambiguous columns, malformed quotes and fractions of a penny", () => {
    expect(() =>
      parsePayrollCsv(
        "Employee Reference,Period End,Gross Pay,Gross,Income Tax,Employee NI,Employer NI,Net Pay\n" +
          "TEST-01,2026-04-12,100,100,0,0,0,100",
        testPubId,
      ),
    ).toThrow("multiple columns that could represent grossPayPence");

    expect(() =>
      parsePayrollCsv(
        "Employee Reference,Period End,Gross Pay,Income Tax,Employee NI,Employer NI,Net Pay\n" +
          'TEST-01,2026-04-12,"100.001",0,0,0,100',
        testPubId,
      ),
    ).toThrow("no more than 2 decimal places");

    expect(() =>
      parsePayrollCsv(
        "Employee Reference,Period End,Gross Pay,Income Tax,Employee NI,Employer NI,Net Pay\n" +
          'TEST-01,2026-04-12,"1,23.00",0,0,0,1',
        testPubId,
      ),
    ).toThrow("no more than 2 decimal places");

    expect(() =>
      parsePayrollCsv(
        "Employee Reference,Period End,Gross Pay,Income Tax,Employee NI,Employer NI,Net Pay\n" +
          'TEST-01,2026-04-12,"100,0,0,0,100',
        testPubId,
      ),
    ).toThrow("unterminated quoted field");
  });

  it("rejects invalid tenant IDs and duplicate payroll identities", () => {
    expect(() => parsePayrollCsv("a,b\n1,2", "not-a-pub")).toThrow("valid pub ID");
    const duplicateCsv =
      "Employee Reference,Period End,Gross Pay,Income Tax,Employee NI,Employer NI,Net Pay\n" +
      "TEST-01,2026-04-12,100,0,0,0,100\n" +
      "test-01,2026-04-12,100,0,0,0,100";
    expect(() => parsePayrollCsv(duplicateCsv, testPubId)).toThrow("duplicate employee-period");
  });
});
