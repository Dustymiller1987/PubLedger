import type { PubContext } from "../domain/pub-context.js";

export type HmrcServiceArea = "vat" | "paye";

export interface HmrcOAuthTokenSet {
  accessToken: string;
  refreshToken: string;
  tokenType: "Bearer";
  expiresAt: string;
  scopes: string[];
}

export interface EncryptedTokenPayload {
  ciphertext: Uint8Array;
  keyVersion: string;
}

export interface EncryptedHmrcTokenRecord extends EncryptedTokenPayload {
  pubId: string;
  service: HmrcServiceArea;
  expiresAt: string;
  scopes: string[];
}

export interface HmrcOAuthTokenRepository {
  find(pubId: string, service: HmrcServiceArea): Promise<EncryptedHmrcTokenRecord | null>;
  upsert(record: EncryptedHmrcTokenRecord): Promise<void>;
  delete(pubId: string, service: HmrcServiceArea): Promise<void>;
}

export interface HmrcTokenCipher {
  encrypt(tokens: HmrcOAuthTokenSet): Promise<EncryptedTokenPayload>;
  decrypt(payload: EncryptedTokenPayload): Promise<HmrcOAuthTokenSet>;
}

export interface FraudPreventionHeaderProvider {
  requiredHeaders(service: HmrcServiceArea): readonly string[];
  createHeaders(
    context: PubContext,
    service: HmrcServiceArea,
  ): Promise<Readonly<Record<string, string>>>;
}

export class HmrcIntegrationNotConfiguredError extends Error {
  readonly statusCode = 503;

  constructor(message: string) {
    super(message);
    this.name = "HmrcIntegrationNotConfiguredError";
  }
}
