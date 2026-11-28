import { consumeApproval } from "./l-escanor-approval.server";
import { createAgentPlan } from "./l-escanor-agent-planner";
import { executeTool } from "./l-escanor-tools";
import { checkToolPermission } from "./l-escanor-permissions";

export type AgentExecutionResult = {
  success: boolean;
  task: string;
  tool: string | null;
  output: string;
  reason: string;
  latencyMs: number;
};

export async function executeAgentRequest(
  prompt: string,
  approved = false,
): Promise<AgentExecutionResult> {
  const started = Date.now();
  const plan = createAgentPlan(prompt);

  if (!plan.requiresExecution || !plan.selectedTool || !plan.input) {
    return {
      success: false,
      task: plan.task,
      tool: null,
      output: "",
      reason: plan.reason,
      latencyMs: Date.now() - started,
    };
  }

  // Check permission before executing any tool.
  const permission = checkToolPermission(plan.selectedTool, approved);

  if (!permission.allowed) {
    return {
      success: false,
      task: plan.task,
      tool: plan.selectedTool,
      output: "",
      reason: permission.reason,
      latencyMs: Date.now() - started,
    };
  }

  // Execute only after permission is granted.
  const result = await executeTool(plan.selectedTool, plan.input);

  if (!result.success) {
    return {
      success: false,
      task: plan.task,
      tool: plan.selectedTool,
      output: "",
      reason: result.error,
      latencyMs: Date.now() - started,
    };
  }

  return {
    success: true,
    task: plan.task,
    tool: plan.selectedTool,
    output: result.output,
    reason: plan.reason,
    latencyMs: Date.now() - started,
  };
}

export async function executeApprovedAgentRequest(
  approvalId: string,
  ownerSessionId: string,
): Promise<AgentExecutionResult> {
  const started = Date.now();

  const approval = consumeApproval(approvalId, ownerSessionId);

  if (!approval.allowed) {
    return {
      success: false,
      task: "general",
      tool: null,
      output: "",
      reason: approval.reason,
      latencyMs: Date.now() - started,
    };
  }

  const permission = checkToolPermission(approval.tool, true);

  if (!permission.allowed) {
    return {
      success: false,
      task: "general",
      tool: approval.tool,
      output: "",
      reason: permission.reason,
      latencyMs: Date.now() - started,
    };
  }

  const result = await executeTool(approval.tool, approval.input);

  if (!result.success) {
    return {
      success: false,
      task: "general",
      tool: approval.tool,
      output: "",
      reason: result.error,
      latencyMs: Date.now() - started,
    };
  }

  return {
    success: true,
    task: "general",
    tool: approval.tool,
    output: result.output,
    reason: "Approved tool executed successfully.",
    latencyMs: Date.now() - started,
  };
}
