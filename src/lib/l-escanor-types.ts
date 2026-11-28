import type { UIMessage } from "ai";

export type RouteMetadata = {
  level: "L0" | "L5";
  path:
    "Deterministic" | "Local Qwen 2.5 7B" | "Local Qwen 2.5 7B (fallback)" | "Local Qwen 2.5 VL 3B";
  latencyMs: number;
  tokensAvoided: number;
  task?: "arithmetic" | "unit-conversion" | "coding" | "writing" | "reasoning" | "general";
  complexity?: "low" | "medium" | "high";
  routingConfidence?: number;
  estimatedInputTokens?: number;
  /** Provider-reported usage. These values are only present when Ollama reports them. */
  measuredInputTokens?: number;
  measuredOutputTokens?: number;
  measuredTotalTokens?: number;
  tokenUsageSource?: "measured" | "estimated";
  routeReason?: string;
};

export type EscanorMessage = UIMessage<RouteMetadata>;

export type EscanorThread = {
  id: string;
  title: string;
  updatedAt: number;
  messages: EscanorMessage[];
};
