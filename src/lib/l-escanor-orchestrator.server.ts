import type { LanguageModel } from "ai";

import { assessLocalModelResourceFit } from "./l-escanor-hardware.server";
import {
  instantiateLanguageModel,
  type CatalogDiscoveryOptions,
  type DiscoveredModelCatalog,
} from "./l-escanor-model-catalog.server";
import type { ModelDescriptor, RoutingPolicyConfig } from "./l-escanor-model-types";
import {
  classifyTask,
  estimateComplexity,
  estimateInputTokens,
  estimateRoutingConfidence,
  type TaskComplexity,
  type TaskType,
} from "./l-escanor-policy";
import { resolveLocally } from "./l-escanor-router";
import { classifyProviderError } from "./providers/provider-types.server";

export const DEFAULT_ROUTING_POLICY: RoutingPolicyConfig = {
  allowPaidModels: false,
  preferLocalModels: true,
  allowFreeCloudModels: true,
  localOnly: false,
};

export type HistoricalModelStat = {
  modelId: string;
  avgLatencyMs: number;
  sampleCount: number;
  avgCorrectnessScore?: number;
  avgTokensPerSec?: number;
};

export type OrchestratedCandidate = {
  descriptor: ModelDescriptor;
  score: number;
  reason: string;
  resourceNote: string;
  createLanguageModel: () => LanguageModel;
};

export type OrchestrationPlan =
  | {
      kind: "deterministic";
      task: TaskType;
      complexity: TaskComplexity;
      routingConfidence: number;
      estimatedInputTokens: number;
      reason: string;
      localAnswerText: string;
    }
  | {
      kind: "model-execution";
      task: TaskType;
      complexity: TaskComplexity;
      routingConfidence: number;
      estimatedInputTokens: number;
      policy: RoutingPolicyConfig;
      candidates: OrchestratedCandidate[];
      primaryReason: string;
      manualSelectionApplied: boolean;
    }
  | {
      kind: "rejected";
      status: 400 | 403 | 503;
      reason: string;
      task: TaskType;
      complexity: TaskComplexity;
      estimatedInputTokens: number;
      policy: RoutingPolicyConfig;
    };

export function resolveRoutingPolicy(raw: unknown): RoutingPolicyConfig {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ...DEFAULT_ROUTING_POLICY };
  }

  const record = raw as Record<string, unknown>;
  const preferredRaw = record["preferredModelId"];
  const preferredModelId =
    typeof preferredRaw === "string" && preferredRaw.trim() ? preferredRaw.trim() : undefined;

  return {
    // Strictly OFF by default; must be explicitly true.
    allowPaidModels: record["allowPaidModels"] === true,
    preferLocalModels: record["preferLocalModels"] !== false,
    allowFreeCloudModels: record["allowFreeCloudModels"] !== false,
    localOnly: record["localOnly"] === true,
    ...(preferredModelId ? { preferredModelId } : {}),
  };
}

function isModelPermittedByPolicy(
  model: ModelDescriptor,
  policy: RoutingPolicyConfig,
): { permitted: true } | { permitted: false; status: 403 | 503; reason: string } {
  if (policy.localOnly && model.locality !== "local") {
    return {
      permitted: false,
      status: 403,
      reason: `Local-only privacy mode is active. Request content cannot be transmitted to ${model.displayName}.`,
    };
  }

  if (model.tier === "paid" && !policy.allowPaidModels) {
    return {
      permitted: false,
      status: 403,
      reason: `Paid model ${model.displayName} is blocked because paid-model usage is disabled by policy.`,
    };
  }

  if (model.tier === "unknown" && !policy.allowPaidModels) {
    return {
      permitted: false,
      status: 403,
      reason: `Model ${model.displayName} has unknown pricing and cannot run without paid opt-in.`,
    };
  }

  if (model.tier === "free-cloud" && !policy.allowFreeCloudModels) {
    return {
      permitted: false,
      status: 403,
      reason: `Free cloud model ${model.displayName} is disabled by current provider policy.`,
    };
  }

  if (!model.available) {
    return {
      permitted: false,
      status: 503,
      reason: `${model.displayName} is currently unavailable: ${model.availabilityReason}`,
    };
  }

  return { permitted: true };
}

function scoreCandidate(options: {
  model: ModelDescriptor;
  task: TaskType;
  complexity: TaskComplexity;
  hasImages: boolean;
  estimatedInputTokens: number;
  policy: RoutingPolicyConfig;
  catalog: DiscoveredModelCatalog;
  historicalStats?: HistoricalModelStat[];
}): { score: number; reason: string; resourceNote: string } {
  const {
    model,
    task,
    complexity,
    hasImages,
    estimatedInputTokens,
    policy,
    catalog,
    historicalStats,
  } = options;

  let score = 0;

  if (model.locality === "local") {
    score += policy.preferLocalModels ? 50 : 15;
  } else if (model.tier === "free-cloud") {
    score += policy.preferLocalModels ? 20 : 45;
  } else if (model.tier === "paid") {
    // Only reachable if allowPaidModels === true; still keep below free tiers for automatic ordering.
    score += 1;
  }

  if (hasImages && model.supportsVision) score += 60;
  if (task === "coding" && model.capabilities.includes("coding")) score += 16;
  if (task === "reasoning" && model.capabilities.includes("reasoning")) score += 16;

  // Prefer models whose context window accommodates prompt + response headroom.
  const neededContext = estimatedInputTokens + 1500;
  if (model.contextWindow !== null) {
    if (model.contextWindow >= neededContext) {
      score += 10;
    } else {
      score -= 35;
    }
  }

  const runningModels = catalog.models.filter((m) => m.running);
  const resourceFit = assessLocalModelResourceFit({
    model,
    hardware: catalog.hardware,
    runningModels,
    contextLength: Math.min(8192, Math.max(4096, neededContext)),
  });

  if (model.locality === "local") {
    score -= resourceFit.penaltyScore;

    // Penalize loading an uncached heavier model when GPU utilization is already high (>85%).
    if (
      !model.running &&
      catalog.hardware.gpuUtilizationPercent !== null &&
      catalog.hardware.gpuUtilizationPercent !== undefined &&
      catalog.hardware.gpuUtilizationPercent >= 85
    ) {
      score -= 10;
    }

    // On low/medium tasks or constrained VRAM, prefer smaller suitable models.
    if (complexity === "low" && model.vramEstimateGb !== undefined && model.vramEstimateGb <= 4.5) {
      score += 8;
    }
  }

  // Factor benchmark correctness first, then latency/throughput when sufficient history exists.
  const stat = historicalStats?.find((s) => s.modelId === model.id || s.modelId === model.modelId);
  if (stat) {
    if (typeof stat.avgCorrectnessScore === "number") {
      if (stat.avgCorrectnessScore >= 85) score += 12;
      else if (stat.avgCorrectnessScore < 50) score -= 14;
    }
    if (stat.sampleCount >= 3) {
      if (stat.avgLatencyMs < 1500) score += 6;
      else if (stat.avgLatencyMs > 8000) score -= 6;
    }
  }

  const reason =
    model.locality === "local"
      ? `Selected local model ${model.displayName} because ${task} (${complexity} complexity) fits local execution (${resourceFit.note}).`
      : `Selected free cloud model ${model.displayName} (${model.costLabel}). Request content is sent to ${model.provider}.`;

  return {
    score,
    reason,
    resourceNote: resourceFit.note,
  };
}

export function planOrchestration(options: {
  prompt: string;
  hasImages: boolean;
  totalHistoryChars?: number;
  policy: RoutingPolicyConfig;
  catalog: DiscoveredModelCatalog;
  discoveryOptions?: CatalogDiscoveryOptions;
  historicalStats?: HistoricalModelStat[];
}): OrchestrationPlan {
  const {
    prompt,
    hasImages,
    totalHistoryChars = prompt.length,
    policy,
    catalog,
    discoveryOptions = {},
    historicalStats,
  } = options;

  const task = classifyTask(prompt, hasImages);
  const complexity = estimateComplexity(prompt, task);
  const routingConfidence = estimateRoutingConfidence(prompt, task);
  const estimatedInputTokens = estimateInputTokens(prompt) + Math.ceil(totalHistoryChars / 4);

  // Preserve deterministic L0 path when no images and local solver handles it cleanly.
  if (!hasImages && prompt.trim()) {
    const localResult = resolveLocally(prompt);
    if (localResult) {
      return {
        kind: "deterministic",
        task,
        complexity,
        routingConfidence,
        estimatedInputTokens: estimateInputTokens(prompt),
        reason: "Resolved deterministically at Level 0 without language-model inference.",
        localAnswerText: localResult.text,
      };
    }
  }

  // Handle manual model selection with strict policy, capability, and availability checks.
  if (policy.preferredModelId && policy.preferredModelId !== "auto") {
    const selected = catalog.models.find(
      (m) => m.id === policy.preferredModelId || m.modelId === policy.preferredModelId,
    );

    if (!selected) {
      return {
        kind: "rejected",
        status: 400,
        reason: `Selected model "${policy.preferredModelId}" was not found in the discovered registry.`,
        task,
        complexity,
        estimatedInputTokens,
        policy,
      };
    }

    const permissionCheck = isModelPermittedByPolicy(selected, policy);
    if (!permissionCheck.permitted) {
      return {
        kind: "rejected",
        status: permissionCheck.status,
        reason: permissionCheck.reason,
        task,
        complexity,
        estimatedInputTokens,
        policy,
      };
    }

    if (hasImages && !selected.supportsVision) {
      return {
        kind: "rejected",
        status: 400,
        reason: `${selected.displayName} does not support image understanding. Choose Auto or a vision-capable model.`,
        task,
        complexity,
        estimatedInputTokens,
        policy,
      };
    }

    const modelInstance = instantiateLanguageModel(selected, discoveryOptions, {
      numCtx: 8192,
    });
    if (!modelInstance) {
      return {
        kind: "rejected",
        status: 503,
        reason: `Could not initialize ${selected.displayName}. Check provider credentials and runtime status.`,
        task,
        complexity,
        estimatedInputTokens,
        policy,
      };
    }

    // Build fallback candidates excluding paid models unless explicitly permitted,
    // and excluding cloud models when localOnly is true.
    const fallbackPool = buildEligibleCandidates({
      excludeId: selected.id,
      hasImages,
      task,
      complexity,
      estimatedInputTokens,
      policy,
      catalog,
      discoveryOptions,
      ...(historicalStats ? { historicalStats } : {}),
    });

    const manualCandidate: OrchestratedCandidate = {
      descriptor: selected,
      score: 1000,
      reason: `Manual selection: ${selected.displayName}${selected.locality === "cloud" ? ` (cloud request sent to ${selected.provider})` : " (local execution)"}.`,
      resourceNote: selected.availabilityReason,
      createLanguageModel: () => modelInstance,
    };

    return {
      kind: "model-execution",
      task,
      complexity,
      routingConfidence,
      estimatedInputTokens,
      policy,
      candidates: [manualCandidate, ...fallbackPool],
      primaryReason: manualCandidate.reason,
      manualSelectionApplied: true,
    };
  }

  const candidates = buildEligibleCandidates({
    hasImages,
    task,
    complexity,
    estimatedInputTokens,
    policy,
    catalog,
    discoveryOptions,
    ...(historicalStats ? { historicalStats } : {}),
  });

  if (candidates.length === 0) {
    const reason = policy.localOnly
      ? hasImages
        ? "Local-only privacy mode is active and no vision-capable local Ollama model is available."
        : "Local-only privacy mode is active and no local Ollama model is available. Cloud fallback is blocked."
      : hasImages
        ? "No vision-capable local or eligible free cloud model is currently available."
        : "No eligible local Ollama or free cloud model is currently available. Start Ollama or configure GEMINI_API_KEY / OPENROUTER_API_KEY on the server.";

    return {
      kind: "rejected",
      status: 503,
      reason,
      task,
      complexity,
      estimatedInputTokens,
      policy,
    };
  }

  return {
    kind: "model-execution",
    task,
    complexity,
    routingConfidence,
    estimatedInputTokens,
    policy,
    candidates,
    primaryReason: candidates[0]!.reason,
    manualSelectionApplied: false,
  };
}

function buildEligibleCandidates(options: {
  excludeId?: string;
  hasImages: boolean;
  task: TaskType;
  complexity: TaskComplexity;
  estimatedInputTokens: number;
  policy: RoutingPolicyConfig;
  catalog: DiscoveredModelCatalog;
  discoveryOptions: CatalogDiscoveryOptions;
  historicalStats?: HistoricalModelStat[];
}): OrchestratedCandidate[] {
  const {
    excludeId,
    hasImages,
    task,
    complexity,
    estimatedInputTokens,
    policy,
    catalog,
    discoveryOptions,
    historicalStats,
  } = options;

  const eligible = catalog.models.filter((model) => {
    if (excludeId && model.id === excludeId) return false;
    if (hasImages && !model.supportsVision) return false;
    if (!model.capabilities.includes("text")) return false;
    const check = isModelPermittedByPolicy(model, policy);
    return check.permitted;
  });

  // Paid models must NEVER be automatic fallback candidates unless allowPaidModels is explicitly true.
  const scored = eligible
    .map((model) => {
      const scoredInfo = scoreCandidate({
        model,
        task,
        complexity,
        hasImages,
        estimatedInputTokens,
        policy,
        catalog,
        ...(historicalStats ? { historicalStats } : {}),
      });
      return {
        model,
        ...scoredInfo,
      };
    })
    .sort((a, b) => b.score - a.score);

  const candidates: OrchestratedCandidate[] = [];
  for (const item of scored) {
    const lm = instantiateLanguageModel(item.model, discoveryOptions, { numCtx: 8192 });
    if (!lm) continue;
    candidates.push({
      descriptor: item.model,
      score: item.score,
      reason: item.reason,
      resourceNote: item.resourceNote,
      createLanguageModel: () => lm,
    });
  }

  return candidates;
}

export type FallbackAttempt = {
  modelId: string;
  provider: string;
  reason: string;
};

export async function runWithControlledFallback<T>(options: {
  candidates: OrchestratedCandidate[];
  maxAttempts?: number;
  executeCandidate: (candidate: OrchestratedCandidate) => Promise<T>;
}): Promise<
  | {
      ok: true;
      result: T;
      selectedCandidate: OrchestratedCandidate;
      attempts: FallbackAttempt[];
    }
  | {
      ok: false;
      attempts: FallbackAttempt[];
      errorMessage: string;
    }
> {
  const maxAttempts = Math.min(options.candidates.length, options.maxAttempts ?? 4);
  const attempts: FallbackAttempt[] = [];

  for (const candidate of options.candidates.slice(0, maxAttempts)) {
    try {
      const result = await options.executeCandidate(candidate);
      return {
        ok: true,
        result,
        selectedCandidate: candidate,
        attempts,
      };
    } catch (error) {
      const classified = classifyProviderError(error);
      attempts.push({
        modelId: candidate.descriptor.id,
        provider: candidate.descriptor.provider,
        reason: classified.message,
      });

      if (!classified.retryable) {
        return {
          ok: false,
          attempts,
          errorMessage: classified.message,
        };
      }
    }
  }

  return {
    ok: false,
    attempts,
    errorMessage:
      attempts.length > 0
        ? `All eligible models failed (${attempts.map((a) => `${a.modelId}: ${a.reason}`).join("; ")}).`
        : "No eligible models were available to execute this request.",
  };
}
