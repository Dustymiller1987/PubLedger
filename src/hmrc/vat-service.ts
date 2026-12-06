import {
  assertFinanceRole,
  assertPubContext,
  type PubContext,
} from "../domain/pub-context.js";
import { assertIsoDate } from "../payroll/money.js";
import type { VatBoxAmounts } from "../vat/types.js";
import { VAT_BOX_KEYS } from "../vat/types.js";
import { HmrcIntegrationNotConfiguredError } from "./types.js";

export interface VatObligationQuery {
  from: string;
  to: string;
}

export interface VatObligation {
  periodKey: string;
  startDate: string;
  endDate: string;
  dueDate: string;
  receivedDate: string | null;
  status: "O" | "F";
}

export interface VatReturnDraft {
  pubId: string;
  periodKey: string;
  periodEnd: string;
  boxes: VatBoxAmounts;
}

export interface VatSubmissionReceipt {
  receiptId: string;
  processedAt: string;
}

export interface HmrcVatService {
  listObligations(
    context: PubContext,
    query: VatObligationQuery,
  ): Promise<VatObligation[]>;
  submitReturn(
    context: PubContext,
    draft: VatReturnDraft,
  ): Promise<VatSubmissionReceipt>;
}

export class ShadowHmrcVatService implements HmrcVatService {
  async listObligations(
    context: PubContext,
    query: VatObligationQuery,
  ): Promise<VatObligation[]> {
    assertFinanceRole(context);
    assertIsoDate(query.from, "VAT obligation start date");
    assertIsoDate(query.to, "VAT obligation end date");
    if (query.from > query.to) {
      throw new RangeError("VAT obligation start date must not follow its end date.");
    }
    throw new HmrcIntegrationNotConfiguredError(
      "HMRC VAT obligations are not connected; no request was sent.",
    );
  }

  async submitReturn(
    context: PubContext,
    draft: VatReturnDraft,
  ): Promise<VatSubmissionReceipt> {
    assertFinanceRole(context);
    assertPubContext(context, draft.pubId);
    assertIsoDate(draft.periodEnd, "VAT return period end");
    if (!draft.periodKey.trim()) {
      throw new RangeError("A VAT return period key is required.");
    }
    for (const box of VAT_BOX_KEYS) {
      if (!Number.isSafeInteger(draft.boxes[box])) {
        throw new RangeError(`VAT ${box} must be a safe integer number of pence.`);
      }
    }
    throw new HmrcIntegrationNotConfiguredError(
      "HMRC VAT submission is not connected; no return was sent.",
    );
  }
}
