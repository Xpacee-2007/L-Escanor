import type { LanguageModel } from "ai";

import { assessLocalModelResourceFit, getHardwareSnapshot } from "./l-escanor-hardware.server";
import {
  classifyTask,
  estimateComplexity,
  type TaskComplexity,
  type TaskType,
} from "./l-escanor-policy";
import { resolveLocally } from "./l-escanor-router";
import type {
  HardwareSnapshot,
  ModelCapability,
  ModelDescriptor,
  ModelRecommendation,
  PromptPolicyPreferences,
  ProviderConnectionStatus,
} from "./l-escanor-model-types";
import { geminiProviderAdapter } from "./providers/gemini.server";
import { getOllamaBaseUrl, ollamaProviderAdapter } from "./providers/ollama.server";
import { openAiProviderAdapter } from "./providers/openai.server";
import { openRouterProviderAdapter } from "./providers/openrouter.server";
import type {
  ModelProviderAdapter,
  ProviderDiscoveryContext,
} from "./providers/provider-types.server";

export const REGISTERED_PROVIDER_ADAPTERS: ModelProviderAdapter[] = [
  ollamaProviderAdapter,
  geminiProviderAdapter,
  openRouterProviderAdapter,
  openAiProviderAdapter,
];

export type CatalogDiscoveryOptions = {
  localOnly?: boolean;
  allowPaidModels?: boolean;
  preferredModelId?: string;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
  skipGpuProbe?: boolean;
  adapters?: ModelProviderAdapter[];
};

export type DiscoveredModelCatalog = {
  models: ModelDescriptor[];
  providers: ProviderConnectionStatus[];
  hardware: HardwareSnapshot;
  ollamaReachable: boolean;
  ollamaBaseUrl: string;
  checkedAt: number;
};

export type ExecutableModelCandidate = {
  descriptor: ModelDescriptor;
  createLanguageModel: (opts?: { temperature?: number; numCtx?: number }) => LanguageModel;
};

export function createDiscoveryContext(
  options: CatalogDiscoveryOptions = {},
): ProviderDiscoveryContext {
  return {
    localOnly: Boolean(options.localOnly),
    allowPaidModels: Boolean(options.allowPaidModels),
    fetchImpl: options.fetchImpl ?? fetch,
    env: options.env ?? (typeof process !== "undefined" ? process.env : {}),
  };
}

export async function discoverModelCatalog(
  options: CatalogDiscoveryOptions = {},
): Promise<DiscoveredModelCatalog> {
  const ctx = createDiscoveryContext(options);
  const adapters = options.adapters ?? REGISTERED_PROVIDER_ADAPTERS;

  const [results, hardware] = await Promise.all([
    Promise.all(adapters.map((adapter) => adapter.discover(ctx))),
    getHardwareSnapshot({
      env: ctx.env,
      ...(options.skipGpuProbe !== undefined ? { skipGpuProbe: options.skipGpuProbe } : {}),
    }),
  ]);

  const models = results.flatMap((result) => result.models);
  const providers = results.map((result) => result.status);
  const ollamaStatus = providers.find((p) => p.provider === "ollama");

  return {
    models,
    providers,
    hardware,
    ollamaReachable: Boolean(ollamaStatus?.reachable),
    ollamaBaseUrl: getOllamaBaseUrl(ctx.env),
    checkedAt: Date.now(),
  };
}

export function instantiateLanguageModel(
  descriptor: ModelDescriptor,
  options: CatalogDiscoveryOptions = {},
  modelOpts?: { temperature?: number; numCtx?: number },
): LanguageModel | null {
  const ctx = createDiscoveryContext(options);
  const adapters = options.adapters ?? REGISTERED_PROVIDER_ADAPTERS;
  const adapter = adapters.find((item) => item.id === descriptor.provider);
  if (!adapter) return null;
  return adapter.createLanguageModel(descriptor, ctx, modelOpts);
}

function scoreLocalModelForPromptTools(
  model: ModelDescriptor,
  catalog: DiscoveredModelCatalog,
): number {
  let score = 0;
  if (!model.supportsVision) score += 20;
  const runningModels = catalog.models.filter((m) => m.running);
  const fit = assessLocalModelResourceFit({
    model,
    hardware: catalog.hardware,
    runningModels,
    contextLength: 4096,
  });
  score -= fit.penaltyScore;
  if (model.vramEstimateGb !== undefined) {
    score += Math.max(0, 10 - model.vramEstimateGb);
  }
  return score;
}

export function selectPromptIntelligenceCandidates(
  catalog: DiscoveredModelCatalog,
  prefs: PromptPolicyPreferences,
  discoveryOptions: CatalogDiscoveryOptions = {},
): ExecutableModelCandidate[] {
  const eligible = catalog.models.filter((model) => {
    if (!model.available) return false;
    if (!model.capabilities.includes("text")) return false;
    if (prefs.localOnly && model.locality !== "local") return false;
    if (!prefs.allowPaidModels && model.tier === "paid") return false;
    return true;
  });

  const localModels = eligible
    .filter((m) => m.locality === "local")
    .sort(
      (a, b) =>
        scoreLocalModelForPromptTools(b, catalog) - scoreLocalModelForPromptTools(a, catalog),
    );
  const freeCloudModels = eligible.filter((m) => m.tier === "free-cloud");
  const paidModels = prefs.allowPaidModels ? eligible.filter((m) => m.tier === "paid") : [];

  const ordered: ModelDescriptor[] = [];
  const preferred = prefs.preferredModelId
    ? eligible.find((m) => m.id === prefs.preferredModelId || m.modelId === prefs.preferredModelId)
    : undefined;

  if (preferred) {
    ordered.push(preferred);
  }

  for (const group of [localModels, freeCloudModels, paidModels]) {
    for (const model of group) {
      if (!ordered.some((existing) => existing.id === model.id)) {
        ordered.push(model);
      }
    }
  }

  const candidates: ExecutableModelCandidate[] = [];
  for (const descriptor of ordered) {
    const model = instantiateLanguageModel(descriptor, discoveryOptions, {
      temperature: 0.1,
      numCtx: 4096,
    });
    if (model) {
      candidates.push({
        descriptor,
        createLanguageModel: () => model,
      });
    }
  }

  return candidates;
}

function requiredCapabilityForTask(task: TaskType, hasImages: boolean): ModelCapability {
  if (hasImages) return "vision";
  if (task === "coding") return "coding";
  if (task === "reasoning") return "reasoning";
  return "text";
}

export type RecommendationHistoryHint = {
  modelId: string;
  avgLatencyMs: number;
  sampleCount: number;
  avgCorrectnessScore?: number;
  avgTokensPerSec?: number;
};

function scoreCatalogFit(
  model: ModelDescriptor,
  task: TaskType,
  complexity: TaskComplexity,
  hasImages: boolean,
  catalog: DiscoveredModelCatalog,
  historicalStats?: RecommendationHistoryHint[],
): number {
  const needed = requiredCapabilityForTask(task, hasImages);
  let score = 0;

  if (model.capabilities.includes(needed)) score += 40;
  if (model.available) score += 30;
  if (model.locality === "local") score += 20;
  if (model.tier === "free-local") score += 15;
  if (model.tier === "free-cloud") score += 10;

  if (complexity === "high" && model.contextWindow !== null && model.contextWindow >= 32768) {
    score += 8;
  }

  if (model.locality === "local") {
    const runningModels = catalog.models.filter((m) => m.running);
    const fit = assessLocalModelResourceFit({
      model,
      hardware: catalog.hardware,
      runningModels,
      contextLength: 8192,
    });
    score -= fit.penaltyScore;

    if (
      !model.running &&
      catalog.hardware.gpuUtilizationPercent !== null &&
      catalog.hardware.gpuUtilizationPercent !== undefined &&
      catalog.hardware.gpuUtilizationPercent >= 85
    ) {
      score -= 10;
    }

    if (complexity === "low" && model.vramEstimateGb !== undefined && model.vramEstimateGb <= 4.5) {
      score += 8;
    }
  }

  const stat = historicalStats?.find((s) => s.modelId === model.id || s.modelId === model.modelId);
  if (stat) {
    if (typeof stat.avgCorrectnessScore === "number") {
      if (stat.avgCorrectnessScore >= 85) score += 12;
      else if (stat.avgCorrectnessScore < 50) score -= 14;
    }
    if (stat.sampleCount >= 3 && stat.avgLatencyMs < 1500) {
      score += 6;
    }
  }

  return score;
}

export function recommendModelForPrompt(options: {
  prompt: string;
  hasImages?: boolean;
  catalog: DiscoveredModelCatalog;
  prefs: PromptPolicyPreferences;
  historicalStats?: RecommendationHistoryHint[];
}): ModelRecommendation {
  const { prompt, hasImages = false, catalog, prefs, historicalStats } = options;

  if (!hasImages && prompt.trim() && resolveLocally(prompt)) {
    return {
      recommendedModelName: "Deterministic Local Solver (L0)",
      recommendedModelId: "deterministic:l0",
      provider: "deterministic",
      locality: "local",
      tier: "free-local",
      available: true,
      availabilityStatus: "available",
      reason:
        "This request is deterministic arithmetic or unit conversion and requires zero model tokens.",
    };
  }

  const task = classifyTask(prompt, hasImages);
  const complexity = estimateComplexity(prompt, task);
  const neededCapability = requiredCapabilityForTask(task, hasImages);

  const policyAllowed = catalog.models.filter((model) => {
    if (prefs.localOnly && model.locality !== "local") return false;
    if (!prefs.allowPaidModels && model.tier === "paid") return false;
    return true;
  });

  const capableModels = policyAllowed.filter((m) => m.capabilities.includes(neededCapability));
  const pool = capableModels.length > 0 ? capableModels : policyAllowed;

  if (pool.length === 0) {
    return {
      recommendedModelName: "No eligible model configured",
      recommendedModelId: null,
      provider: "ollama",
      locality: "local",
      tier: "free-local",
      available: false,
      availabilityStatus: "unavailable",
      reason: prefs.localOnly
        ? "Local-only privacy mode is enabled and no local Ollama models were detected."
        : "No local Ollama models or free cloud providers are currently configured.",
    };
  }

  const ranked = [...pool].sort(
    (a, b) =>
      scoreCatalogFit(b, task, complexity, hasImages, catalog, historicalStats) -
      scoreCatalogFit(a, task, complexity, hasImages, catalog, historicalStats),
  );

  const top = ranked[0]!;
  const availableFallback = ranked.find((m) => m.available && m.id !== top.id);

  const privacyNote = prefs.localOnly
    ? "Local-only privacy active."
    : "Local-first, free-first policy active (paid models disabled).";

  const reason = top.available
    ? `Selected for ${task} (${complexity} complexity) requiring ${neededCapability}; ${top.availabilityReason} ${privacyNote}`
    : `${top.displayName} fits ${task} (${complexity} complexity) best, but is currently ${top.availabilityStatus}. ${availableFallback ? `Available fallback: ${availableFallback.displayName}.` : "No fallback model is currently available."}`;

  return {
    recommendedModelName: top.displayName,
    recommendedModelId: top.id,
    provider: top.provider,
    locality: top.locality,
    tier: top.tier,
    available: top.available,
    availabilityStatus: top.availabilityStatus,
    reason,
    ...(availableFallback
      ? {
          fallbackModelName: availableFallback.displayName,
          fallbackModelId: availableFallback.id,
        }
      : {}),
  };
}
