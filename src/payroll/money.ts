export type Pence = number;

export function assertPence(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative integer number of pence.`);
  }
}

export function roundRatio(numerator: number, denominator: number): number {
  if (!Number.isSafeInteger(numerator) || denominator <= 0) {
    throw new RangeError("Invalid amount or denominator for rounding.");
  }
  return Math.floor(numerator / denominator + 0.5);
}

export function calculatePercentagePence(amountPence: Pence, basisPoints: number): Pence {
  assertPence(amountPence, "Amount");
  if (!Number.isInteger(basisPoints) || basisPoints < 0) {
    throw new RangeError("Rate must be a non-negative whole number of basis points.");
  }
  return roundRatio(amountPence * basisPoints, 10000);
}

export function calculateHourlyPayPence(hours: number, hourlyRatePence: Pence): Pence {
  assertPence(hourlyRatePence, "Hourly rate");
  if (!Number.isFinite(hours) || hours < 0) {
    throw new RangeError("Hours must be a finite non-negative number.");
  }
  return Math.round(hours * hourlyRatePence + Number.EPSILON);
}

export function assertIsoDate(value: string, label: string): void {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    throw new RangeError(`${label} must be an ISO calendar date (YYYY-MM-DD).`);
  }
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (
    date.getUTCFullYear() !== Number(match[1]) ||
    date.getUTCMonth() !== Number(match[2]) - 1 ||
    date.getUTCDate() !== Number(match[3])
  ) {
    throw new RangeError(`${label} must be a real calendar date.`);
  }
}
