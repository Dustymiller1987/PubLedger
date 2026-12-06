export type PubRole = "owner" | "admin" | "member" | "manager" | "finance" | "payroll";

export interface PubContext {
  userId: string;
  pubId: string;
  role: PubRole;
}

export interface PubMembershipReader {
  getRoleForUser(pubId: string, userId: string): Promise<PubRole | null>;
}

export class PubAccessError extends Error {
  constructor(
    message: string,
    readonly statusCode: 401 | 403,
  ) {
    super(message);
    this.name = "PubAccessError";
  }
}

export async function requirePubContext(
  userId: string | null,
  requestedPubId: string,
  memberships: PubMembershipReader,
): Promise<PubContext> {
  if (!userId) {
    throw new PubAccessError("Authentication is required.", 401);
  }

  if (!isUuid(requestedPubId)) {
    throw new PubAccessError("A valid pub ID is required.", 403);
  }

  const role = await memberships.getRoleForUser(requestedPubId, userId);
  if (!role) {
    throw new PubAccessError("You do not have access to this pub.", 403);
  }

  return { userId, pubId: requestedPubId, role };
}

export function assertPubContext(
  context: PubContext,
  rowPubId: string,
): void {
  if (context.pubId !== rowPubId) {
    throw new PubAccessError("The record belongs to a different pub.", 403);
  }
}

export function assertPayrollRole(context: PubContext): void {
  if (!["owner", "admin", "manager", "payroll"].includes(context.role)) {
    throw new PubAccessError("Payroll access is required.", 403);
  }
}

export function assertFinanceRole(context: PubContext): void {
  if (!["owner", "admin", "manager", "finance"].includes(context.role)) {
    throw new PubAccessError("Finance access is required.", 403);
  }
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}
