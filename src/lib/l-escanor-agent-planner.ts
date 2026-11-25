
import {
  classifyTask,
  type TaskType,
} from "./l-escanor-policy";

import { hasTool } from "./l-escanor-tools";

export type AgentPlan = {
  task: TaskType;
  selectedTool: string | null;
  input: Record<string, unknown> | null;
  reason: string;
  requiresExecution: boolean;
};

export function createAgentPlan(prompt: string): AgentPlan {
  const text = prompt.trim();

  if (!text || text.length > 10000) {
    return {
      task: "general",
      selectedTool: null,
      input: null,
      reason: "Invalid or empty request.",
      requiresExecution: false,
    };
  }

  const task = classifyTask(text);

  // Arithmetic planning
  if (task === "arithmetic" && hasTool("calculator")) {
    return {
      task,
      selectedTool: "calculator",
      input: { expression: text },
      reason: "Arithmetic request assigned to deterministic calculator.",
      requiresExecution: true,
    };
  }

  // Unit conversion planning
  if (task === "unit-conversion" && hasTool("unit_converter")) {
    return {
      task,
      selectedTool: "unit_converter",
      input: { request: text },
      reason: "Unit conversion assigned to unit converter.",
      requiresExecution: true,
    };
  }

  // Text analysis planning
  const textAnalysisPattern =
    /\b(analyze|analyse|count|number of)\b.*\b(words|characters|lines|text)\b/i;

  if (textAnalysisPattern.test(text) && hasTool("text_analyzer")) {
    return {
      task,
      selectedTool: "text_analyzer",
      input: {
        text: text.replace(
          /^(?:please\s+)?(?:analyze|analyse)\s+(?:this\s+)?text\s*:\s*/i,
          "",
        ),
      },
      reason: "Text analysis request assigned to text analyzer.",
      requiresExecution: true,
    };
  }

  return {
    task,
    selectedTool: null,
    input: null,
    reason:
      "No suitable registered tool found. Use the existing language-model route.",
    requiresExecution: false,
  };
}
