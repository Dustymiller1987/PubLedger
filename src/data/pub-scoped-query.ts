import type { PubContext } from "../domain/pub-context.js";

export interface PubFilterQuery<TResult> {
  eq(column: "pub_id", value: string): TResult;
}

export function scopeQueryToPub<TResult>(
  query: PubFilterQuery<TResult>,
  context: PubContext,
): TResult {
  return query.eq("pub_id", context.pubId);
}
