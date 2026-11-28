import {
  chooseRoute,
  estimateInputTokens,
  type TaskComplexity,
  type TaskType,
} from "./l-escanor-policy";
import { resolveLocally } from "./l-escanor-router";
import type { EscanorMessage } from "./l-escanor-types";

export type TokenCostInput = {
  inputTokens: number;
  outputTokens: number;
  inputRatePerMillion: number;
  outputRatePerMillion: number;
};

export type TokenCostBreakdown = {
  inputCostUsd: number;
  outputCostUsd: number;
  totalCostUsd: number;
};

export type CostSuggestion = {
  id: string;
  title: string;
  detail: string;
  action?: "recheck" | "rebuild" | "trim-filler";
};

export type PromptCostAnalysis = {
  routeTarget: "deterministic" | "local-llm" | "local-vision";
  configuredModel: string;
  task: TaskType;
  complexity: TaskComplexity;
  routingConfidence: number;
  promptInputTokens: number;
  historyInputTokens: number;
  totalEstimatedInputTokens: number;
  estimatedOutputTokens: { min: number; max: number };
  estimatedCostMin: TokenCostBreakdown;
  estimatedCostMax: TokenCostBreakdown;
  trimmedPrompt: string | null;
  trimmedTokenDelta: number;
  suggestions: CostSuggestion[];
};

const FILLER_PREFIX_RE =
  /^(?:(?:hi|hello|hey)(?:\s+l-?escanor)?[,!.\s]+)?(?:(?:please\s+)?(?:could|can|would)\s+you\s+(?:please\s+)?|(?:please\s+)?help\s+me\s+(?:to\s+)?|i\s+(?:would\s+like|want)\s+you\s+to\s+|please\s+)/i;

function sanitizeNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Computes token cost using:
 * Cost = (Input Tokens * Input Rate + Output Tokens * Output Rate) / 1,000,000
 */
export function calculateApiTokenCost(input: TokenCostInput): TokenCostBreakdown {
  const inputTokens = sanitizeNonNegative(input.inputTokens);
  const outputTokens = sanitizeNonNegative(input.outputTokens);
  const inputRate = sanitizeNonNegative(input.inputRatePerMillion);
  const outputRate = sanitizeNonNegative(input.outputRatePerMillion);

  const inputCostUsd = (inputTokens * inputRate) / 1_000_000;
  const outputCostUsd = (outputTokens * outputRate) / 1_000_000;

  return {
    inputCostUsd,
    outputCostUsd,
    totalCostUsd: inputCostUsd + outputCostUsd,
  };
}

export function formatUsd(amount: number): string {
  const safe = sanitizeNonNegative(amount);
  if (safe === 0) return "$0.00";
  if (safe < 0.0001) return `$${safe.toFixed(6)}`;
  if (safe < 0.01) return `$${safe.toFixed(4)}`;
  return `$${safe.toFixed(2)}`;
}

function estimateOutputRange(
  routeTarget: PromptCostAnalysis["routeTarget"],
  complexity: TaskComplexity,
): { min: number; max: number } {
  if (routeTarget === "deterministic") {
    return { min: 0, max: 0 };
  }
  if (routeTarget === "local-vision") {
    return { min: 120, max: 400 };
  }
  switch (complexity) {
    case "low":
      return { min: 40, max: 160 };
    case "medium":
      return { min: 150, max: 450 };
    case "high":
      return { min: 350, max: 900 };
  }
}

function estimateHistoryTokens(messages: EscanorMessage[]): number {
  let chars = 0;
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === "text") {
        chars += part.text.length;
      }
    }
  }
  return chars > 0 ? Math.ceil(chars / 4) : 0;
}

function stripConversationalFiller(prompt: string): string {
  const collapsed = prompt.trim().replace(/[ \t]+/g, " ");
  const withoutPrefix = collapsed.replace(FILLER_PREFIX_RE, "").trim();
  if (!withoutPrefix) return collapsed;
  return withoutPrefix.charAt(0).toUpperCase() + withoutPrefix.slice(1);
}

export function analyzePromptCostAndSuggestions(options: {
  prompt: string;
  hasImages?: boolean;
  historyMessages?: EscanorMessage[];
  inputRatePerMillion?: number;
  outputRatePerMillion?: number;
}): PromptCostAnalysis {
  const prompt = options.prompt.trim();
  const hasImages = Boolean(options.hasImages);
  const historyMessages = options.historyMessages ?? [];
  const inputRatePerMillion = sanitizeNonNegative(options.inputRatePerMillion ?? 0);
  const outputRatePerMillion = sanitizeNonNegative(options.outputRatePerMillion ?? 0);

  const decision = chooseRoute(prompt);
  const localResult = !hasImages && prompt ? resolveLocally(prompt) : null;

  const routeTarget: PromptCostAnalysis["routeTarget"] = hasImages
    ? "local-vision"
    : localResult
      ? "deterministic"
      : "local-llm";

  const configuredModel =
    routeTarget === "deterministic"
      ? "Deterministic local solver (L0)"
      : routeTarget === "local-vision"
        ? "Local Qwen 2.5 VL 3B (Ollama)"
        : "Local Qwen 2.5 7B (Ollama)";

  const promptInputTokens = prompt ? estimateInputTokens(prompt) : 0;
  const historyInputTokens =
    routeTarget === "deterministic" ? 0 : estimateHistoryTokens(historyMessages);
  const totalEstimatedInputTokens = promptInputTokens + historyInputTokens;
  const estimatedOutputTokens = estimateOutputRange(routeTarget, decision.complexity);

  const estimatedCostMin = calculateApiTokenCost({
    inputTokens: totalEstimatedInputTokens,
    outputTokens: estimatedOutputTokens.min,
    inputRatePerMillion,
    outputRatePerMillion,
  });

  const estimatedCostMax = calculateApiTokenCost({
    inputTokens: totalEstimatedInputTokens,
    outputTokens: estimatedOutputTokens.max,
    inputRatePerMillion,
    outputRatePerMillion,
  });

  const trimmedCandidate = prompt ? stripConversationalFiller(prompt) : "";
  const trimmedTokenDelta =
    trimmedCandidate && trimmedCandidate !== prompt
      ? promptInputTokens - estimateInputTokens(trimmedCandidate)
      : 0;
  const trimmedPrompt = trimmedTokenDelta > 0 ? trimmedCandidate : null;

  const suggestions: CostSuggestion[] = [];

  if (!prompt && !hasImages) {
    suggestions.push({
      id: "empty",
      title: "Enter a prompt to inspect route and token estimates",
      detail:
        "Type a message in chat or enter cloud provider rates below to compare estimated per-request costs.",
    });
  } else if (routeTarget === "deterministic") {
    suggestions.push({
      id: "deterministic",
      title: "Resolved locally without model inference (L0)",
      detail:
        "This request matches the deterministic solver, so no language-model input or output tokens are spent.",
    });
  } else {
    if (trimmedPrompt) {
      suggestions.push({
        id: "trim-filler",
        title: `Trim conversational filler (~${trimmedTokenDelta} fewer input tokens)`,
        detail:
          "Removing polite lead-ins keeps your core instruction intact while shrinking prompt tokens.",
        action: "trim-filler",
      });
    }

    if (
      (decision.complexity === "high" || promptInputTokens > 60) &&
      !/\b(bullet|concise|brief|short|table|json|words?|sentences?|steps?)\b/i.test(prompt)
    ) {
      suggestions.push({
        id: "constrain-output",
        title: "Specify an output format or length limit",
        detail:
          "Output tokens are typically more expensive than input tokens. Adding a concise format target in Prompt Builder helps cap response length.",
        action: "rebuild",
      });
    }

    if (historyInputTokens > 400 || historyMessages.length >= 6) {
      suggestions.push({
        id: "history-context",
        title: `Thread history adds ~${historyInputTokens} estimated input tokens`,
        detail:
          "Prior messages in this audience are sent with each model request. Start a New decree when switching to an unrelated topic.",
      });
    }

    if (promptInputTokens > 0 && decision.complexity !== "low") {
      suggestions.push({
        id: "recheck",
        title: "Verify clarity before sending",
        detail:
          "Use Prompt Rechecker to fix ambiguities so you avoid follow-up turns that double token usage.",
        action: "recheck",
      });
    }

    if (hasImages) {
      suggestions.push({
        id: "vision-note",
        title: "Image routing uses local Qwen 2.5 VL 3B",
        detail: "Vision attachments add image token overhead; keep text instructions concise.",
      });
    }

    if (suggestions.length === 0) {
      suggestions.push({
        id: "lean-prompt",
        title: "Prompt is already concise",
        detail:
          "No redundant lead-in filler detected. Local Qwen 2.5 7B incurs $0.00 in per-token API charges (hardware compute only).",
      });
    }
  }

  return {
    routeTarget,
    configuredModel,
    task: decision.task,
    complexity: decision.complexity,
    routingConfidence: decision.routingConfidence,
    promptInputTokens,
    historyInputTokens,
    totalEstimatedInputTokens,
    estimatedOutputTokens,
    estimatedCostMin,
    estimatedCostMax,
    trimmedPrompt,
    trimmedTokenDelta,
    suggestions,
  };
}
