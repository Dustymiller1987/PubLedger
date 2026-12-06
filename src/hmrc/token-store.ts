import {
  assertFinanceRole,
  assertPayrollRole,
  assertPubContext,
  type PubContext,
} from "../domain/pub-context.js";
import type {
  EncryptedHmrcTokenRecord,
  HmrcOAuthTokenRepository,
  HmrcOAuthTokenSet,
  HmrcServiceArea,
  HmrcTokenCipher,
} from "./types.js";

export class EncryptedHmrcTokenStore {
  constructor(
    private readonly repository: HmrcOAuthTokenRepository,
    private readonly cipher: HmrcTokenCipher,
  ) {}

  async get(
    context: PubContext,
    service: HmrcServiceArea,
  ): Promise<HmrcOAuthTokenSet | null> {
    assertServiceRole(context, service);
    const record = await this.repository.find(context.pubId, service);
    if (!record) return null;

    assertPubContext(context, record.pubId);
    if (record.service !== service) {
      throw new RangeError("Stored HMRC credentials do not match the requested service.");
    }
    assertEncryptedRecord(record);

    const tokens = await this.cipher.decrypt(record);
    assertTokenSet(tokens);
    if (
      tokens.expiresAt !== record.expiresAt ||
      tokens.scopes.join("\n") !== record.scopes.join("\n")
    ) {
      throw new RangeError("Stored HMRC credential metadata does not match its encrypted payload.");
    }
    return tokens;
  }

  async save(
    context: PubContext,
    service: HmrcServiceArea,
    tokens: HmrcOAuthTokenSet,
  ): Promise<void> {
    assertServiceRole(context, service);
    assertTokenSet(tokens);
    const encrypted = await this.cipher.encrypt(tokens);
    const record: EncryptedHmrcTokenRecord = {
      pubId: context.pubId,
      service,
      expiresAt: tokens.expiresAt,
      scopes: [...tokens.scopes],
      ciphertext: encrypted.ciphertext,
      keyVersion: encrypted.keyVersion,
    };
    assertEncryptedRecord(record);
    await this.repository.upsert(record);
  }

  async delete(context: PubContext, service: HmrcServiceArea): Promise<void> {
    assertServiceRole(context, service);
    await this.repository.delete(context.pubId, service);
  }
}

function assertServiceRole(context: PubContext, service: HmrcServiceArea): void {
  if (service === "vat") {
    assertFinanceRole(context);
    return;
  }
  if (service === "paye") {
    assertPayrollRole(context);
    return;
  }
  throw new RangeError("Unsupported HMRC service area.");
}

function assertEncryptedRecord(record: EncryptedHmrcTokenRecord): void {
  if (
    record.ciphertext.length === 0 ||
    !record.keyVersion.trim() ||
    !Number.isFinite(Date.parse(record.expiresAt)) ||
    record.scopes.length === 0 ||
    record.scopes.some((scope) => !scope.trim())
  ) {
    throw new RangeError("Encrypted HMRC credential record is incomplete.");
  }
}

function assertTokenSet(tokens: HmrcOAuthTokenSet): void {
  if (
    tokens.tokenType !== "Bearer" ||
    !tokens.accessToken.trim() ||
    !tokens.refreshToken.trim() ||
    !Number.isFinite(Date.parse(tokens.expiresAt)) ||
    tokens.scopes.length === 0 ||
    tokens.scopes.some((scope) => !scope.trim()) ||
    new Set(tokens.scopes).size !== tokens.scopes.length
  ) {
    throw new RangeError("HMRC OAuth token set is incomplete or invalid.");
  }
}
