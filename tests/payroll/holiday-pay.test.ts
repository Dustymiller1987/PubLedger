import { describe, expect, it } from "vitest";
import {
  accrueIrregularHolidayHours,
  calculateIrregularHolidayPay,
} from "../../src/payroll/holiday-pay.js";

describe("irregular-hours holiday calculations", () => {
  const pubId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const employeeId = "55555555-5555-4555-8555-555555555555";

  it("accrues 12.07 percent and rounds to the nearest hour", () => {
    expect(accrueIrregularHolidayHours(30)).toBe(4);
    expect(accrueIrregularHolidayHours(10)).toBe(1);
  });

  it("uses the most recent 52 paid weeks and ignores unpaid weeks", () => {
    const history = [
      { pubId, employeeId, weekEnding: "2026-03-22", paidWeek: true, grossPayPence: 10000, hoursWorked: 10 },
      { pubId, employeeId, weekEnding: "2026-03-29", paidWeek: false, grossPayPence: 0, hoursWorked: 0 },
      { pubId, employeeId, weekEnding: "2026-04-05", paidWeek: true, grossPayPence: 20000, hoursWorked: 20 },
    ];
    const result = calculateIrregularHolidayPay(history, 2);
    expect(result.paidWeeksUsed).toBe(2);
    expect(result.averageWeeklyPayPence).toBe(15000);
    expect(result.holidayPayPence).toBe(2000);
  });

  it("rejects histories beyond the 104-week lookback", () => {
    const history = Array.from({ length: 105 }, () => ({
      pubId,
      employeeId,
      weekEnding: "2026-04-05",
      paidWeek: true,
      grossPayPence: 1000,
      hoursWorked: 1,
    }));
    expect(() => calculateIrregularHolidayPay(history, 1)).toThrow("outside supported limits");
  });
});
