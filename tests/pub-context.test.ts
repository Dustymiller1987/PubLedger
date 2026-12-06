import { describe, expect, it } from "vitest";
import {
  assertPubContext,
  requirePubContext,
  type PubRole,
} from "../src/domain/pub-context.js";
import { scopeQueryToPub } from "../src/data/pub-scoped-query.js";

const pubA = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const pubB = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("pub access context", () => {
  it("only creates a context for an explicit membership", async () => {
    const reader = {
      getRoleForUser: async (pubId: string): Promise<PubRole | null> =>
        pubId === pubA ? "payroll" : null,
    };

    await expect(requirePubContext(userA, pubA, reader)).resolves.toEqual({
      userId: userA,
      pubId: pubA,
      role: "payroll",
    });
    await expect(requirePubContext(userA, pubB, reader)).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it("rejects a row from another pub", () => {
    expect(() =>
      assertPubContext({ userId: userA, pubId: pubA, role: "finance" }, pubB),
    ).toThrow("different pub");
  });

  it("adds a pub_id filter to data queries", () => {
    const query = {
      eq: (column: "pub_id", value: string) => ({ column, value }),
    };
    expect(
      scopeQueryToPub(query, { userId: userA, pubId: pubA, role: "finance" }),
    ).toEqual({ column: "pub_id", value: pubA });
  });
});
