import { describe, expect, it } from "vitest";
import { calculateStandardVatReturn } from "../../src/vat/calculator.js";
import type { VatTransactionInput } from "../../src/vat/calculator.js";
import { testPubId } from "../helpers/shadow-payslip.js";

const financeContext = {
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  pubId: testPubId,
  role: "finance" as const,
};

describe("standard invoice-basis VAT box calculation", () => {
  it("calculates boxes 1–9 with per-entry rates and recoverability", () => {
    const transactions: VatTransactionInput[] = [
      {
        pubId: testPubId,
        transactionId: "sale-1",
        taxPointDate: "2026-06-02",
        kind: "sale",
        amountPence: 12000,
        amountBasis: "gross",
        vatRateBasisPoints: 2000,
      },
      {
        pubId: testPubId,
        transactionId: "sale-2",
        taxPointDate: "2026-06-03",
        kind: "sale",
        amountPence: 1000,
        amountBasis: "net",
        vatRateBasisPoints: 500,
      },
      {
        pubId: testPubId,
        transactionId: "purchase-1",
        taxPointDate: "2026-06-04",
        kind: "purchase",
        amountPence: 10000,
        amountBasis: "gross",
        vatRateBasisPoints: 2000,
        recoverableVatBasisPoints: 5000,
      },
      {
        pubId: testPubId,
        transactionId: "eu-acquisition-1",
        taxPointDate: "2026-06-05",
        kind: "eu-acquisition",
        amountPence: 10000,
        amountBasis: "net",
        vatRateBasisPoints: 2000,
        recoverableVatBasisPoints: 10000,
      },
      {
        pubId: testPubId,
        transactionId: "eu-dispatch-1",
        taxPointDate: "2026-06-06",
        kind: "eu-dispatch",
        amountPence: 5000,
        amountBasis: "net",
        vatRateBasisPoints: 0,
      },
      {
        pubId: testPubId,
        transactionId: "outside-scope-1",
        taxPointDate: "2026-06-07",
        kind: "outside-scope",
        amountPence: 50000,
        amountBasis: "net",
        vatRateBasisPoints: 0,
        outsideScopeBox: "exclude",
      },
      {
        pubId: testPubId,
        transactionId: "next-period-sale",
        taxPointDate: "2026-07-01",
        kind: "sale",
        amountPence: 12000,
        amountBasis: "gross",
        vatRateBasisPoints: 2000,
      },
    ];

    const result = calculateStandardVatReturn(
      financeContext,
      { startDate: "2026-06-01", endDate: "2026-06-30" },
      transactions,
    );

    expect(result.periodEnd).toBe("2026-06-30");
    expect(result.boxes).toEqual({
      box1: 2050,
      box2: 2000,
      box3: 4050,
      box4: 2834,
      box5: 1216,
      box6: 16000,
      box7: 18333,
      box8: 5000,
      box9: 10000,
    });
  });

  it("rounds a half-penny VAT calculation away from zero", () => {
    const result = calculateStandardVatReturn(
      financeContext,
      { startDate: "2026-06-01", endDate: "2026-06-30" },
      [{
        pubId: testPubId,
        transactionId: "rounding",
        taxPointDate: "2026-06-15",
        kind: "sale",
        amountPence: 3,
        amountBasis: "gross",
        vatRateBasisPoints: 10000,
      }],
    );

    expect(result.boxes.box1).toBe(2);
    expect(result.boxes.box6).toBe(1);
  });

  it("requires explicit Box 6, Box 7, or excluded classification for outside-scope values", () => {
    const transactions: VatTransactionInput[] = [
      {
        pubId: testPubId,
        transactionId: "outside-output",
        taxPointDate: "2026-06-10",
        kind: "outside-scope",
        amountPence: 5000,
        amountBasis: "net",
        vatRateBasisPoints: 0,
        outsideScopeBox: "box6",
      },
      {
        pubId: testPubId,
        transactionId: "outside-input",
        taxPointDate: "2026-06-11",
        kind: "outside-scope",
        amountPence: 4000,
        amountBasis: "net",
        vatRateBasisPoints: 0,
        outsideScopeBox: "box7",
      },
      {
        pubId: testPubId,
        transactionId: "outside-excluded",
        taxPointDate: "2026-06-12",
        kind: "outside-scope",
        amountPence: 6000,
        amountBasis: "net",
        vatRateBasisPoints: 0,
        outsideScopeBox: "exclude",
      },
    ];
    const result = calculateStandardVatReturn(
      financeContext,
      { startDate: "2026-06-01", endDate: "2026-06-30" },
      transactions,
    );

    expect(result.boxes.box6).toBe(5000);
    expect(result.boxes.box7).toBe(4000);
  });

  it("requires explicit purchase recoverability and rejects cross-pub transactions", () => {
    const period = { startDate: "2026-06-01", endDate: "2026-06-30" };
    const purchase: VatTransactionInput = {
      pubId: testPubId,
      transactionId: "purchase",
      taxPointDate: "2026-06-15",
      kind: "purchase",
      amountPence: 12000,
      amountBasis: "gross",
      vatRateBasisPoints: 2000,
    };

    expect(() =>
      calculateStandardVatReturn(financeContext, period, [purchase]),
    ).toThrow("recoverable VAT percentage");
    expect(() =>
      calculateStandardVatReturn(financeContext, period, [{
        ...purchase,
        pubId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        recoverableVatBasisPoints: 10000,
      }]),
    ).toThrow("different pub");
    expect(() =>
      calculateStandardVatReturn(
        { ...financeContext, role: "member" },
        period,
        [],
      ),
    ).toThrow("Finance access");
  });
});
