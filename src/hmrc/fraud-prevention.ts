import type { PubContext } from "../domain/pub-context.js";
import type { FraudPreventionHeaderProvider, HmrcServiceArea } from "./types.js";

const hmrcFraudHeaderPattern = /^Gov-(Client|Vendor)-[A-Za-z0-9-]+$/;
const placeholderValuePattern = /^(?:<[^>]+>|todo|tbd|placeholder|unknown|n\/a)$/i;

export async function collectFraudPreventionHeaders(
  provider: FraudPreventionHeaderProvider,
  context: PubContext,
  service: HmrcServiceArea,
): Promise<Readonly<Record<string, string>>> {
  const requiredHeaders = provider.requiredHeaders(service);
  if (requiredHeaders.length === 0) {
    if (service !== "vat") return {};
    throw new RangeError("The HMRC connection profile must declare its required fraud headers.");
  }

  const headers = await provider.createHeaders(context, service);
  for (const name of requiredHeaders) {
    if (!hmrcFraudHeaderPattern.test(name) || !headers[name]?.trim()) {
      throw new RangeError(`Required HMRC fraud prevention header is missing: ${name}.`);
    }
  }
  for (const [name, value] of Object.entries(headers)) {
    if (
      !hmrcFraudHeaderPattern.test(name) ||
      !value.trim() ||
      placeholderValuePattern.test(value.trim()) ||
      /[\r\n]/.test(value)
    ) {
      throw new RangeError(`Invalid HMRC fraud prevention header: ${name}.`);
    }
  }
  return headers;
}
