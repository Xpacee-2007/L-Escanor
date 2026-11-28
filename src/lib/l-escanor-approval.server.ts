import { randomUUID } from "node:crypto";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "consumed" | "expired";

type ApprovalRecord = {
  id: string;
  ownerSessionId: string;
  tool: string;
  input: unknown;
  status: ApprovalStatus;
  createdAt: number;
  expiresAt: number;
};

export const APPROVAL_SESSION_COOKIE = "l-escanor-approval-session";
const APPROVAL_TTL_MS = 2 * 60 * 1000;
const MAX_APPROVALS = 200;

const approvals = new Map<string, ApprovalRecord>();

function cleanupApprovals(now = Date.now()): void {
  for (const [id, record] of approvals) {
    if (record.expiresAt <= now || record.status === "consumed" || record.status === "rejected") {
      approvals.delete(id);
    }
  }

  if (approvals.size < MAX_APPROVALS) return;

  const oldest = [...approvals.values()].sort((a, b) => a.createdAt - b.createdAt);
  const overflow = approvals.size - MAX_APPROVALS + 1;

  for (const record of oldest.slice(0, overflow)) {
    approvals.delete(record.id);
  }
}

function parseCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;

  for (const part of header.split(";")) {
    const [rawName, ...rawValue] = part.trim().split("=");

    if (rawName === name && rawValue.length > 0) {
      try {
        return decodeURIComponent(rawValue.join("="));
      } catch {
        return undefined;
      }
    }
  }

  return undefined;
}

export function getApprovalSessionId(request: Request): string | undefined {
  const value = parseCookie(request.headers.get("cookie"), APPROVAL_SESSION_COOKIE);

  return value && /^[a-f0-9-]{36}$/i.test(value) ? value : undefined;
}

export function createApprovalSessionId(): string {
  return randomUUID();
}

export function approvalSessionCookie(sessionId: string, request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";

  return `${APPROVAL_SESSION_COOKIE}=${encodeURIComponent(sessionId)}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=600${secure}`;
}

export function createApprovalRequest(tool: string, input: unknown, ownerSessionId: string) {
  const now = Date.now();
  cleanupApprovals(now);

  const record: ApprovalRecord = {
    id: randomUUID(),
    ownerSessionId,
    tool,
    input,
    status: "pending",
    createdAt: now,
    expiresAt: now + APPROVAL_TTL_MS,
  };

  approvals.set(record.id, record);

  return {
    id: record.id,
    tool: record.tool,
    status: record.status,
    expiresAt: record.expiresAt,
  };
}

export function decideApproval(id: string, decision: "approve" | "reject", ownerSessionId: string) {
  cleanupApprovals();
  const record = approvals.get(id);

  if (!record || record.ownerSessionId !== ownerSessionId) {
    return { success: false, reason: "Approval request not found." };
  }

  if (record.status !== "pending") {
    return { success: false, reason: "Approval request is no longer pending." };
  }

  if (Date.now() >= record.expiresAt) {
    record.status = "expired";
    return { success: false, reason: "Approval request expired." };
  }

  record.status = decision === "approve" ? "approved" : "rejected";

  return { success: true, status: record.status };
}

export function consumeApproval(id: string, ownerSessionId: string) {
  cleanupApprovals();
  const record = approvals.get(id);

  if (!record || record.ownerSessionId !== ownerSessionId) {
    return { allowed: false as const, reason: "Approval request not found." };
  }

  if (record.status !== "approved") {
    return { allowed: false as const, reason: "Approval has not been granted." };
  }

  if (Date.now() >= record.expiresAt) {
    record.status = "expired";
    return { allowed: false as const, reason: "Approval request expired." };
  }

  // Consume before returning the stored action. A token cannot be replayed.
  record.status = "consumed";

  return {
    allowed: true as const,
    tool: record.tool,
    input: record.input,
    reason: "Approval verified and consumed.",
  };
}
