import taxRates from "./config/uk_tax_rates_2026_27.json" with { type: "json" };
import { assertIsoDate, roundRatio } from "./money.js";

export interface HolidayWeek {
  pubId: string;
  employeeId: string;
  weekEnding: string;
  paidWeek: boolean;
  grossPayPence: number;
  hoursWorked: number;
}

export interface IrregularHolidayPay {
  paidWeeksUsed: number;
  averageWeeklyPayPence: number;
  averageWeeklyHours: number;
  averageHourlyPayPence: number;
  holidayHours: number;
  holidayPayPence: number;
}

export function accrueIrregularHolidayHours(hoursWorked: number): number {
  if (!Number.isFinite(hoursWorked) || hoursWorked < 0) {
    throw new RangeError("Hours worked must be a finite non-negative number.");
  }
  const accrued =
    (hoursWorked * taxRates.holiday.irregularWorkerAccrualRateBasisPoints) / 10000;
  return Math.floor(accrued + 0.5);
}

export function calculateIrregularHolidayPay(
  history: HolidayWeek[],
  holidayHours: number,
): IrregularHolidayPay {
  if (
    history.length > taxRates.holiday.maximumLookbackWeeks ||
    !Number.isFinite(holidayHours) ||
    holidayHours < 0
  ) {
    throw new RangeError("Holiday history or requested holiday hours are outside supported limits.");
  }

  for (const week of history) {
    assertIsoDate(week.weekEnding, "Holiday week ending");
    if (
      !Number.isInteger(week.grossPayPence) ||
      week.grossPayPence < 0 ||
      !Number.isFinite(week.hoursWorked) ||
      week.hoursWorked < 0
    ) {
      throw new RangeError("Holiday history contains an invalid paid week.");
    }
  }
  if (history.some((week, index) => index > 0 && week.weekEnding <= history[index - 1].weekEnding)) {
    throw new RangeError("Holiday history must be ordered oldest to newest without duplicate weeks.");
  }
  if (
    history.some(
      (week, index) =>
        index > 0 &&
        Date.parse(`${week.weekEnding}T00:00:00Z`) -
          Date.parse(`${history[index - 1].weekEnding}T00:00:00Z`) !==
          7 * 24 * 60 * 60 * 1000,
    )
  ) {
    throw new RangeError("Holiday history must include each consecutive calendar week.");
  }

  const paidWeeks = history
    .filter((week) => week.paidWeek)
    .slice(-taxRates.holiday.averagePaidWeeks);
  if (paidWeeks.length === 0) {
    throw new RangeError("At least one paid week is required to calculate holiday pay.");
  }

  const totalPayPence = paidWeeks.reduce((sum, week) => sum + week.grossPayPence, 0);
  if (
    history.some(
      (week) => week.pubId !== history[0].pubId || week.employeeId !== history[0].employeeId,
    )
  ) {
    throw new RangeError("Holiday history must belong to one pub and one employee.");
  }
  const totalHoursMilli = paidWeeks.reduce(
    (sum, week) => sum + Math.round(week.hoursWorked * 1000),
    0,
  );
  const averageWeeklyPayPence = roundRatio(totalPayPence, paidWeeks.length);
  const averageWeeklyHours = totalHoursMilli / (1000 * paidWeeks.length);
  const averageHourlyPayPence =
    totalHoursMilli === 0
      ? 0
      : roundRatio(totalPayPence * 1000, totalHoursMilli);
  if (holidayHours > 0 && totalHoursMilli === 0) {
    throw new RangeError("Worked hours are required to calculate hourly holiday pay.");
  }
  const holidayPayPence =
    totalHoursMilli === 0
      ? 0
      : roundRatio(totalPayPence * Math.round(holidayHours * 1000), totalHoursMilli);

  return {
    paidWeeksUsed: paidWeeks.length,
    averageWeeklyPayPence,
    averageWeeklyHours,
    averageHourlyPayPence,
    holidayHours,
    holidayPayPence,
  };
}
