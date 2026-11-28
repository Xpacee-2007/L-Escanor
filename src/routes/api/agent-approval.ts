import { createFileRoute } from "@tanstack/react-router";
import { decideApproval, getApprovalSessionId } from "@/lib/l-escanor-approval.server";
import { executeApprovedAgentRequest } from "@/lib/l-escanor-agent-executor";

type ApprovalRequestBody = {
  approvalId?: unknown;
  decision?: unknown;
};

async function handleApproval(request: Request) {
  if (request.method !== "POST") {
    return Response.json({ success: false, reason: "Method not allowed." }, { status: 405 });
  }

  let body: ApprovalRequestBody;

  try {
    body = (await request.json()) as ApprovalRequestBody;
  } catch {
    return Response.json({ success: false, reason: "Invalid JSON request." }, { status: 400 });
  }

  if (
    typeof body.approvalId !== "string" ||
    body.approvalId.length > 128 ||
    typeof body.decision !== "string" ||
    !["approve", "reject"].includes(body.decision)
  ) {
    return Response.json({ success: false, reason: "Invalid approval request." }, { status: 400 });
  }

  const decision = body.decision as "approve" | "reject";
  const ownerSessionId = getApprovalSessionId(request);

  if (!ownerSessionId) {
    return Response.json(
      { success: false, reason: "Approval request not found." },
      { status: 409, headers: { "Cache-Control": "no-store" } },
    );
  }

  const result = decideApproval(body.approvalId, decision, ownerSessionId);

  if (!result.success) {
    return Response.json(result, {
      status: 409,
      headers: { "Cache-Control": "no-store" },
    });
  }

  if (decision === "reject") {
    return Response.json(
      {
        success: true,
        status: "rejected",
        reason: "Action rejected. No tool was executed.",
      },
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  }

  const execution = await executeApprovedAgentRequest(body.approvalId, ownerSessionId);

  return Response.json(execution, {
    headers: { "Cache-Control": "no-store" },
  });
}

export const Route = createFileRoute("/api/agent-approval")({
  server: {
    handlers: {
      POST: ({ request }) => handleApproval(request),
    },
  },
});
