import { describe, expect, it } from "vitest";
import { collectFraudPreventionHeaders } from "../../src/hmrc/fraud-prevention.js";
import { ShadowHmrcPayeService } from "../../src/hmrc/paye-service.js";
import { ShadowHmrcVatService } from "../../src/hmrc/vat-service.js";
import { EncryptedHmrcTokenStore } from "../../src/hmrc/token-store.js";
import type {
  EncryptedHmrcTokenRecord,
  FraudPreventionHeaderProvider,
  HmrcOAuthTokenRepository,
  HmrcOAuthTokenSet,
  HmrcServiceArea,
  HmrcTokenCipher,
} from "../../src/hmrc/types.js";
import { HmrcIntegrationNotConfiguredError } from "../../src/hmrc/types.js";
import { parsePayrollCsv } from "../../src/reconciliation/csv-import.js";
import { createShadowPayslip, testPubId } from "../helpers/shadow-payslip.js";

const tokens: HmrcOAuthTokenSet = {
  accessToken: "test-access-token",
  refreshToken: "test-refresh-token",
  tokenType: "Bearer",
  expiresAt: "2026-12-07T12:00:00.000Z",
  scopes: ["read:vat", "write:vat"],
};

const financeContext = {
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  pubId: testPubId,
  role: "finance" as const,
};

class MemoryTokenRepository implements HmrcOAuthTokenRepository {
  record: EncryptedHmrcTokenRecord | null = null;
  reads = 0;

  async find(
    pubId: string,
    service: HmrcServiceArea,
  ): Promise<EncryptedHmrcTokenRecord | null> {
    this.reads += 1;
    if (this.record?.pubId !== pubId || this.record.service !== service) return null;
    return this.record;
  }

  async upsert(record: EncryptedHmrcTokenRecord): Promise<void> {
    this.record = record;
  }

  async delete(pubId: string, service: HmrcServiceArea): Promise<void> {
    if (this.record?.pubId === pubId && this.record.service === service) {
      this.record = null;
    }
  }
}

class TestCipher implements HmrcTokenCipher {
  private readonly testKey = 0xa5;

  async encrypt(value: HmrcOAuthTokenSet) {
    const cleartext = new TextEncoder().encode(JSON.stringify(value));
    return {
      ciphertext: Uint8Array.from(cleartext, (byte) => byte ^ this.testKey),
      keyVersion: "test-key",
    };
  }

  async decrypt(payload: { ciphertext: Uint8Array }): Promise<HmrcOAuthTokenSet> {
    const cleartext = Uint8Array.from(payload.ciphertext, (byte) => byte ^ this.testKey);
    return JSON.parse(new TextDecoder().decode(cleartext)) as HmrcOAuthTokenSet;
  }
}

describe("HMRC integration readiness", () => {
  it("stores tokens only as encrypted repository payloads and scopes them per pub", async () => {
    const repository = new MemoryTokenRepository();
    const store = new EncryptedHmrcTokenStore(repository, new TestCipher());

    await store.save(financeContext, "vat", tokens);
    expect(repository.record?.pubId).toBe(testPubId);
    expect(repository.record?.service).toBe("vat");
    expect(new TextDecoder().decode(repository.record!.ciphertext)).not.toContain("test-access-token");
    await expect(
      store.get({
        ...financeContext,
        pubId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      }, "vat"),
    ).resolves.toBeNull();
    await expect(store.get(financeContext, "vat")).resolves.toEqual(tokens);

    const readsBeforeDeniedRequest = repository.reads;
    await expect(
      store.get({ ...financeContext, role: "member" }, "vat"),
    ).rejects.toThrow("Finance access");
    expect(repository.reads).toBe(readsBeforeDeniedRequest);
  });

  it("rejects a token record whose scope metadata disagrees with the ciphertext", async () => {
    const repository = new MemoryTokenRepository();
    const store = new EncryptedHmrcTokenStore(repository, new TestCipher());
    await store.save(financeContext, "vat", tokens);
    repository.record!.scopes = ["read:vat"];

    await expect(store.get(financeContext, "vat")).rejects.toThrow(
      "metadata does not match",
    );
  });

  it("keeps PAYE credentials behind payroll permission and a separate service key", async () => {
    const repository = new MemoryTokenRepository();
    const store = new EncryptedHmrcTokenStore(repository, new TestCipher());
    const payrollContext = { ...financeContext, role: "payroll" as const };
    const payeTokens = { ...tokens, scopes: ["read:paye", "write:paye"] };

    await store.save(payrollContext, "paye", payeTokens);
    await expect(store.get(payrollContext, "paye")).resolves.toEqual(payeTokens);
    await expect(store.get(financeContext, "paye")).rejects.toThrow("Payroll access");
  });

  it("requires the connection profile's non-empty HMRC fraud headers", async () => {
    const provider: FraudPreventionHeaderProvider = {
      requiredHeaders: () => [
        "Gov-Client-Connection-Method",
        "Gov-Client-Device-ID",
      ],
      createHeaders: async () => ({
        "Gov-Client-Connection-Method": "WEB_APP_VIA_SERVER",
        "Gov-Client-Device-ID": "11111111-1111-4111-8111-111111111111",
      }),
    };
    await expect(
      collectFraudPreventionHeaders(provider, financeContext, "vat"),
    ).resolves.toHaveProperty("Gov-Client-Device-ID");

    const incomplete: FraudPreventionHeaderProvider = {
      ...provider,
      createHeaders: async () => ({
        "Gov-Client-Connection-Method": "WEB_APP_VIA_SERVER",
      }),
    };
    await expect(
      collectFraudPreventionHeaders(incomplete, financeContext, "vat"),
    ).rejects.toThrow("Gov-Client-Device-ID");

    const placeholder: FraudPreventionHeaderProvider = {
      ...provider,
      createHeaders: async () => ({
        "Gov-Client-Connection-Method": "WEB_APP_VIA_SERVER",
        "Gov-Client-Device-ID": "TODO",
      }),
    };
    await expect(
      collectFraudPreventionHeaders(placeholder, financeContext, "vat"),
    ).rejects.toThrow("Invalid HMRC fraud prevention header");

    await expect(
      collectFraudPreventionHeaders(
        { requiredHeaders: () => [], createHeaders: async () => ({}) },
        financeContext,
        "vat",
      ),
    ).rejects.toThrow("must declare its required fraud headers");

    await expect(
      collectFraudPreventionHeaders(
        { requiredHeaders: () => [], createHeaders: async () => ({}) },
        { ...financeContext, role: "payroll" },
        "paye",
      ),
    ).resolves.toEqual({});
  });

  it("exports payroll JSON/CSV drafts but never pretends to create FPS or EPS XML", () => {
    const service = new ShadowHmrcPayeService();
    const payslip = createShadowPayslip();
    const draft = service.createRunDraft(
      { ...financeContext, role: "payroll" },
      [payslip],
    );

    expect(draft.status).toBe("shadow-export-only-not-for-submission");
    expect(JSON.parse(service.exportRun(
      { ...financeContext, role: "payroll" },
      [payslip],
      "json",
    )).employees[0]).toMatchObject({
      grossPayPence: 10000,
      yearToDate: { grossPayPence: 10000, netPayPence: 8500 },
    });

    const csv = service.exportRun(
      { ...financeContext, role: "payroll" },
      [payslip],
      "csv",
    );
    expect(parsePayrollCsv(csv, testPubId)[0].amounts).toMatchObject({
      grossPayPence: 10000,
      incomeTaxPence: 1000,
      employeeNiPence: 500,
      employerNiPence: 1000,
      netPayPence: 8500,
    });

    expect(() => service.serializeFpsXml({ ...financeContext, role: "payroll" }, draft))
      .toThrow(HmrcIntegrationNotConfiguredError);
    expect(() => service.serializeEpsXml(
      { ...financeContext, role: "payroll" },
      {
        formatVersion: "1.0",
        status: "shadow-export-only-not-for-submission",
        pubId: testPubId,
        taxYear: "2026-27",
        taxPeriodNumber: 1,
        periodEnd: "2026-04-30",
      },
    )).toThrow(HmrcIntegrationNotConfiguredError);

    expect(() => service.exportRun(
      { ...financeContext, role: "payroll" },
      [
        {
          ...payslip,
          employee: { ...payslip.employee, reference: "=1+1" },
        },
      ],
      "csv",
    )).toThrow("cannot be exported as CSV");
  });

  it("keeps the VAT service as an explicit no-network stub", async () => {
    const service = new ShadowHmrcVatService();

    await expect(
      service.listObligations(financeContext, {
        from: "2026-04-01",
        to: "2026-06-30",
      }),
    ).rejects.toThrow(HmrcIntegrationNotConfiguredError);
    await expect(
      service.submitReturn(financeContext, {
        pubId: testPubId,
        periodKey: "123",
        periodEnd: "2026-06-30",
        boxes: {
          box1: 100,
          box2: 0,
          box3: 100,
          box4: 0,
          box5: 100,
          box6: 500,
          box7: 0,
          box8: 0,
          box9: 0,
        },
      }),
    ).rejects.toThrow("no return was sent");
  });
});
