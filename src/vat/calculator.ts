import {
  assertFinanceRole,
  assertPubContext,
  type PubContext,
} from "../domain/pub-context.js";
import { assertIsoDate } from "../payroll/money.js";
import type { VatBoxAmounts, VatReturnFigures } from "./types.js";

export type VatTransactionKind =
  | "sale"
  | "purchase"
  | "eu-acquisition"
  | "eu-dispatch"
  | "outside-scope";

export interface VatAccountingPeriod {
  startDate: string;
  endDate: string;
}

export interface VatTransactionInput {
  pubId: string;
  transactionId: string;
  taxPointDate: string;
  kind: VatTransactionKind;
  amountPence: number;
  amountBasis: "gross" | "net";
  vatRateBasisPoints: number;
  recoverableVatBasisPoints?: number;
  outsideScopeBox?: "box6" | "box7" | "exclude";
}

export function calculateStandardVatReturn(
  context: PubContext,
  period: VatAccountingPeriod,
  transactions: VatTransactionInput[],
): VatReturnFigures {
  assertFinanceRole(context);
  assertIsoDate(period.startDate, "VAT period start");
  assertIsoDate(period.endDate, "VAT period end");
  if (period.startDate > period.endDate) {
    throw new RangeError("VAT period start date must not follow its end date.");
  }

  const seenTransactions = new Set<string>();
  const boxes = emptyVatBoxes();

  for (const transaction of transactions) {
    assertPubContext(context, transaction.pubId);
    assertTransaction(transaction);
    if (seenTransactions.has(transaction.transactionId)) {
      throw new RangeError("VAT calculation contains duplicate transaction IDs.");
    }
    seenTransactions.add(transaction.transactionId);
    if (
      transaction.taxPointDate < period.startDate ||
      transaction.taxPointDate > period.endDate
    ) {
      continue;
    }

    const amounts = deriveAmounts(transaction);
    switch (transaction.kind) {
      case "sale":
        boxes.box1 = addPence(boxes.box1, amounts.vatPence);
        boxes.box6 = addPence(boxes.box6, amounts.netPence);
        break;
      case "purchase":
        boxes.box4 = addPence(
          boxes.box4,
          recoverableVat(amounts.vatPence, getRecoverableVatRate(transaction)),
        );
        boxes.box7 = addPence(boxes.box7, amounts.netPence);
        break;
      case "eu-acquisition":
        boxes.box2 = addPence(boxes.box2, amounts.vatPence);
        boxes.box4 = addPence(
          boxes.box4,
          recoverableVat(amounts.vatPence, getRecoverableVatRate(transaction)),
        );
        boxes.box7 = addPence(boxes.box7, amounts.netPence);
        boxes.box9 = addPence(boxes.box9, amounts.netPence);
        break;
      case "eu-dispatch":
        boxes.box6 = addPence(boxes.box6, amounts.netPence);
        boxes.box8 = addPence(boxes.box8, amounts.netPence);
        break;
      case "outside-scope":
        if (transaction.outsideScopeBox === "box6") {
          boxes.box6 = addPence(boxes.box6, amounts.netPence);
        } else if (transaction.outsideScopeBox === "box7") {
          boxes.box7 = addPence(boxes.box7, amounts.netPence);
        }
        break;
    }
  }

  boxes.box3 = addPence(boxes.box1, boxes.box2);
  boxes.box5 = addPence(boxes.box3, -boxes.box4);
  return { pubId: context.pubId, periodEnd: period.endDate, boxes };
}

function assertTransaction(transaction: VatTransactionInput): void {
  if (
    !["sale", "purchase", "eu-acquisition", "eu-dispatch", "outside-scope"].includes(
      transaction.kind,
    )
  ) {
    throw new RangeError("Unsupported VAT transaction kind.");
  }
  if (!["gross", "net"].includes(transaction.amountBasis)) {
    throw new RangeError("VAT transaction amount basis must be gross or net.");
  }
  if (!transaction.transactionId.trim()) {
    throw new RangeError("Every VAT transaction needs a stable transaction ID.");
  }
  assertIsoDate(transaction.taxPointDate, "VAT transaction tax-point date");
  if (!Number.isSafeInteger(transaction.amountPence)) {
    throw new RangeError("VAT transaction amounts must be safe integer pence.");
  }
  if (
    !Number.isInteger(transaction.vatRateBasisPoints) ||
    transaction.vatRateBasisPoints < 0 ||
    transaction.vatRateBasisPoints > 10000
  ) {
    throw new RangeError("VAT rates must be whole basis points between 0% and 100%.");
  }

  if (transaction.kind === "purchase" || transaction.kind === "eu-acquisition") {
    if (
      typeof transaction.recoverableVatBasisPoints !== "number" ||
      !Number.isInteger(transaction.recoverableVatBasisPoints) ||
      transaction.recoverableVatBasisPoints < 0 ||
      transaction.recoverableVatBasisPoints > 10000
    ) {
      throw new RangeError(
        "Purchase records need a recoverable VAT percentage between 0% and 100%.",
      );
    }
  } else if (transaction.recoverableVatBasisPoints !== undefined) {
    throw new RangeError("Recoverable VAT percentage only applies to purchases.");
  }

  if (transaction.kind === "outside-scope") {
    if (
      transaction.outsideScopeBox !== "box6" &&
      transaction.outsideScopeBox !== "box7" &&
      transaction.outsideScopeBox !== "exclude"
    ) {
      throw new RangeError(
        "Outside-scope transactions must be classified for Box 6, Box 7, or excluded.",
      );
    }
  } else if (transaction.outsideScopeBox !== undefined) {
    throw new RangeError("Outside-scope box classification only applies to outside-scope records.");
  }

  if (
    (transaction.kind === "eu-dispatch" || transaction.kind === "outside-scope") &&
    transaction.vatRateBasisPoints !== 0
  ) {
    throw new RangeError(`${transaction.kind} transactions must use a 0% VAT rate.`);
  }
}

function getRecoverableVatRate(transaction: VatTransactionInput): number {
  if (transaction.recoverableVatBasisPoints === undefined) {
    throw new RangeError("A recoverable VAT percentage is required for purchases.");
  }
  return transaction.recoverableVatBasisPoints;
}

function deriveAmounts(
  transaction: VatTransactionInput,
): { netPence: number; vatPence: number } {
  const rate = BigInt(transaction.vatRateBasisPoints);
  const amount = BigInt(transaction.amountPence);
  if (transaction.amountBasis === "gross") {
    const vatPence = roundHalfAwayFromZero(
      amount * rate,
      10000n + rate,
    );
    return {
      netPence: checkedPence(transaction.amountPence - vatPence),
      vatPence,
    };
  }

  const vatPence = roundHalfAwayFromZero(amount * rate, 10000n);
  return {
    netPence: transaction.amountPence,
    vatPence,
  };
}

function recoverableVat(vatPence: number, recoverableRate: number): number {
  return roundHalfAwayFromZero(
    BigInt(vatPence) * BigInt(recoverableRate),
    10000n,
  );
}

function roundHalfAwayFromZero(numerator: bigint, denominator: bigint): number {
  const sign = numerator < 0n ? -1n : 1n;
  const absolute = numerator < 0n ? -numerator : numerator;
  const rounded = (absolute * 2n + denominator) / (denominator * 2n);
  return checkedPence(Number(sign * rounded));
}

function checkedPence(value: number): number {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError("VAT calculation exceeds the supported integer-pence range.");
  }
  return value;
}

function addPence(left: number, right: number): number {
  return checkedPence(left + right);
}

function emptyVatBoxes(): VatBoxAmounts {
  return {
    box1: 0,
    box2: 0,
    box3: 0,
    box4: 0,
    box5: 0,
    box6: 0,
    box7: 0,
    box8: 0,
    box9: 0,
  };
}
