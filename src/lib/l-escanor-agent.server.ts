import { executeAgentRequest } from "./l-escanor-agent-executor";
import { createAgentPlan } from "./l-escanor-agent-planner";
import { getToolPermission } from "./l-escanor-permissions";
import {
  approvalSessionCookie,
  createApprovalRequest,
  createApprovalSessionId,
  getApprovalSessionId,
} from "./l-escanor-approval.server";

type AgentRequestBody = {
  prompt?: unknown;
};

export async function handleEscanorAgent(request: Request) {
  if (request.method !== "POST") {
    return Response.json({ success: false, reason: "Method not allowed." }, { status: 405 });
  }

  let body: AgentRequestBody;

  try {
    body = (await request.json()) as AgentRequestBody;
  } catch {
    return Response.json({ success: false, reason: "Invalid JSON request." }, { status: 400 });
  }

  if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 10000) {
    return Response.json({ success: false, reason: "Invalid agent prompt." }, { status: 400 });
  }

  try {
    const plan = createAgentPlan(body.prompt);

    if (
      plan.requiresExecution &&
      plan.selectedTool &&
      plan.input &&
      getToolPermission(plan.selectedTool) === "approval-required"
    ) {
      const ownerSessionId = getApprovalSessionId(request) ?? createApprovalSessionId();
      const approval = createApprovalRequest(plan.selectedTool, plan.input, ownerSessionId);

      return Response.json(
        {
          success: false,
          approvalRequired: true,
          approvalId: approval.id,
          tool: approval.tool,
          expiresAt: approval.expiresAt,
          reason: "This action requires your approval.",
        },
        {
          headers: {
            "Cache-Control": "no-store",
            "Set-Cookie": approvalSessionCookie(ownerSessionId, request),
          },
        },
      );
    }

    const result = await executeAgentRequest(body.prompt);

    return Response.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json(
      {
        success: false,
        reason: "Agent execution failed unexpectedly.",
      },
      { status: 500 },
    );
  }
}
