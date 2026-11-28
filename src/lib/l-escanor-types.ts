import type { UIMessage } from "ai";
import type { ModelLocality, ModelPricingTier, ModelProviderId } from "./l-escanor-model-types";

import type { CostCalculationStatus, PricingClassification } from "./l-escanor-pricing";
import type { TokenMeasurementMethod } from "./l-escanor-token-accounting";

export type FallbackAttemptRecord = {
  modelId: string;
  provider: string;
  reason: string;
};

export type RouteTaskType =
  | "arithmetic"
  | "unit-conversion"
  | "coding"
  | "writing"
  | "reasoning"
  | "summarization"
  | "translation"
  | "text-analysis"
  | "image-understanding"
  | "prompt-improvement"
  | "general";

export type RouteMetadata = {
  level: "L0" | "L1" | "L2" | "L5";
  path: string;
  latencyMs: number;
  tokensAvoided: number;
  provider?: ModelProviderId | "deterministic";
  modelId?: string;
  modelName?: string;
  locality?: ModelLocality;
  pricingTier?: ModelPricingTier;
  routingLevelLabel?: "deterministic" | "local-model" | "free-cloud" | "paid-cloud";
  task?: RouteTaskType;
  complexity?: "low" | "medium" | "high";
  routingConfidence?: number;
  estimatedInputTokens?: number;
  /** Provider-reported usage. Only present when the provider returns actual usage counts. */
  measuredInputTokens?: number;
  measuredOutputTokens?: number;
  measuredTotalTokens?: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
  promptInputTokens?: number;
  historyInputTokens?: number;
  toolTokens?: number;
  tokenUsageSource?: "measured" | "estimated";
  tokenMeasurementMethod?: TokenMeasurementMethod;
  requestId?: string;
  routeReason?: string;
  fallbackAttempts?: FallbackAttemptRecord[];
  fallbackReason?: string;
  estimatedCostUsd?: number | null;
  costStatus?: CostCalculationStatus;
  pricingClassification?: PricingClassification;
  pricingVersion?: string;
  pricingSource?: string;
  operatingCostNote?: string;
  contextOptimization?: {
    status: "within-budget" | "optimized" | "exceeds-budget";
    modelContextWindow: number;
    budgetTokens: number;
    originalEstimatedTokens: number;
    optimizedEstimatedTokens: number;
    retainedMessagesCount: number;
    summarizedMessagesCount: number;
    deduplicatedMessagesCount: number;
    tokensSavedEstimate: number;
  };
  cloudDataNotice?: string;
};

export type EscanorMessage = UIMessage<RouteMetadata>;

export type EscanorThread = {
  id: string;
  title: string;
  updatedAt: number;
  messages: EscanorMessage[];
};
