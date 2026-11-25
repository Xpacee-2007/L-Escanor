
import { randomUUID } from "node:crypto";

export type ApprovalStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "consumed"
  | "expired";

type ApprovalRecord = {
  id: string;
  tool: string;
  input: unknown;
  status: ApprovalStatus;
  createdAt: number;
  expiresAt: number;
};

const APPROVAL_TTL_MS = 2 * 60 * 1000;

const approvals = new Map<string, ApprovalRecord>();

export function createApprovalRequest(
  tool: string,
  input: unknown,
) {
  const now = Date.now();
  const id = randomUUID();

  const record: ApprovalRecord = {
    id,
    tool,
    input,
    status: "pending",
    createdAt: now,
    expiresAt: now + APPROVAL_TTL_MS,
  };

  approvals.set(id, record);

  return {
    id,
    tool,
    status: record.status,
    expiresAt: record.expiresAt,
  };
}

export function decideApproval(
  id: string,
  decision: "approve" | "reject",
) {
  const record = approvals.get(id);

  if (!record) {
    return {
      success: false,
      reason: "Approval request not found.",
    };
  }

  if (record.status !== "pending") {
    return {
      success: false,
      reason: "Approval request is no longer pending.",
    };
  }

  if (Date.now() >= record.expiresAt) {
    record.status = "expired";

    return {
      success: false,
      reason: "Approval request expired.",
    };
  }

  record.status = decision === "approve"
    ? "approved"
    : "rejected";

  return {
    success: true,
    status: record.status,
  };
}

export function consumeApproval(id: string) {
  const record = approvals.get(id);

  if (!record) {
    return {
      allowed: false as const,
      reason: "Approval request not found.",
    };
  }

  if (record.status !== "approved") {
    return {
      allowed: false as const,
      reason: "Approval has not been granted.",
    };
  }

  if (Date.now() >= record.expiresAt) {
    record.status = "expired";

    return {
      allowed: false as const,
      reason: "Approval request expired.",
    };
  }

  // Consume before returning the stored action.
  // The same approval cannot be used again.
  record.status = "consumed";

  return {
    allowed: true as const,
    tool: record.tool,
    input: record.input,
    reason: "Approval verified and consumed.",
  };
}
