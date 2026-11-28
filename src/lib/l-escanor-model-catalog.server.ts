import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";
import { createOllama } from "ai-sdk-ollama";

import {
  classifyTask,
  estimateComplexity,
  type TaskComplexity,
  type TaskType,
} from "./l-escanor-policy";
import { resolveLocally } from "./l-escanor-router";
import type {
  ModelCapability,
  ModelDescriptor,
  ModelRecommendation,
  PromptPolicyPreferences,
} from "./l-escanor-model-types";

const DISCOVERY_TIMEOUT_MS = 1500;
const LOCAL_VRAM_LIMIT_GB = 5.5;

type OllamaTagsResponse = {
  models?: Array<{
    name?: unknown;
    model?: unknown;
    size?: unknown;
    details?: {
      parameter_size?: unknown;
      quantization_level?: unknown;
    };
  }>;
};

type OpenRouterModelsResponse = {
  data?: Array<{
    id?: unknown;
    name?: unknown;
    context_length?: unknown;
    pricing?: {
      prompt?: unknown;
      completion?: unknown;
    };
  }>;
};

export type CatalogDiscoveryOptions = {
  localOnly?: boolean;
  allowPaidModels?: boolean;
  preferredModelId?: string;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
};

export type DiscoveredModelCatalog = {
  models: ModelDescriptor[];
  ollamaReachable: boolean;
  ollamaBaseUrl: string;
  checkedAt: number;
};

export type ExecutableModelCandidate = {
  descriptor: ModelDescriptor;
  createLanguageModel: () => LanguageModel;
};

function getEnv(
  env: Record<string, string | undefined> | undefined,
  key: string,
): string | undefined {
  const source = env ?? (typeof process !== "undefined" ? process.env : {});
  const value = source[key]?.trim();
  return value ? value : undefined;
}

function estimateVramFromBytes(sizeBytes: unknown): number | undefined {
  if (typeof sizeBytes !== "number" || !Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return undefined;
  }
  // Approximate model footprint in GiB + ~0.6 GiB KV cache overhead.
  return Number((sizeBytes / (1024 * 1024 * 1024) + 0.6).toFixed(1));
}

function inferOllamaCapabilities(modelName: string): ModelCapability[] {
  const lower = modelName.toLowerCase();
  const caps: ModelCapability[] = ["text", "structured-output"];

  if (/(?:vl|vision|llava|moondream|minicpm-v)/i.test(lower)) {
    caps.push("vision");
  }
  if (/(?:coder|code|deepseek|qwen|llama|mistral|gemma|phi)/i.test(lower)) {
    caps.push("coding");
  }
  if (/(?:r1|thinking|reason|qwen|llama|mistral|gemma)/i.test(lower)) {
    caps.push("reasoning");
  }

  return [...new Set(caps)];
}

function formatOllamaDisplayName(modelName: string): string {
  return `${modelName} (Ollama)`;
}

function getOllamaBaseUrl(env?: Record<string, string | undefined>): string {
  return (getEnv(env, "OLLAMA_BASE_URL") ?? "http://127.0.0.1:11434").replace(/\/+$/, "");
}

function getOllamaApiUrl(baseUrl: string): string {
  return baseUrl.endsWith("/api") ? baseUrl : `${baseUrl}/api`;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  fetchImpl: typeof fetch,
  init?: RequestInit,
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISCOVERY_TIMEOUT_MS);

  try {
    const response = await fetchImpl(url, {
      ...init,
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function discoverOllamaModels(
  baseUrl: string,
  fetchImpl: typeof fetch,
): Promise<{ models: ModelDescriptor[]; reachable: boolean }> {
  const data = await fetchJsonWithTimeout<OllamaTagsResponse>(`${baseUrl}/api/tags`, fetchImpl);

  if (!data || !Array.isArray(data.models)) {
    return { models: [], reachable: false };
  }

  const descriptors: ModelDescriptor[] = [];

  for (const entry of data.models) {
    const rawName =
      typeof entry.name === "string"
        ? entry.name.trim()
        : typeof entry.model === "string"
          ? entry.model.trim()
          : "";
    if (!rawName) continue;

    const vramEstimateGb = estimateVramFromBytes(entry.size);
    const paramSize =
      typeof entry.details?.parameter_size === "string"
        ? entry.details.parameter_size.trim()
        : undefined;
    const fits6GbVram = vramEstimateGb === undefined || vramEstimateGb <= LOCAL_VRAM_LIMIT_GB;

    descriptors.push({
      id: `ollama:${rawName}`,
      modelId: rawName,
      displayName: formatOllamaDisplayName(rawName),
      provider: "ollama",
      locality: "local",
      tier: "free-local",
      capabilities: inferOllamaCapabilities(rawName),
      contextWindow: 8192,
      ...(paramSize ? { parameterSizeLabel: paramSize } : {}),
      ...(vramEstimateGb !== undefined ? { vramEstimateGb } : {}),
      available: true,
      availabilityStatus: "available",
      availabilityReason: fits6GbVram
        ? "Installed locally in Ollama and fits within 6 GB VRAM budget."
        : `Installed locally in Ollama (~${vramEstimateGb} GB est. footprint; may offload to system RAM on 6 GB VRAM).`,
      privacy: "local-only",
      costLabel: "$0.00 API fee (local compute)",
    });
  }

  return { models: descriptors, reachable: true };
}

function buildGoogleFreeCatalog(apiKey: string | undefined, localOnly: boolean): ModelDescriptor[] {
  const candidates: Array<{
    modelId: string;
    displayName: string;
    capabilities: ModelCapability[];
    contextWindow: number;
  }> = [
    {
      modelId: "gemini-2.5-flash",
      displayName: "Gemini 2.5 Flash (Free Tier)",
      capabilities: ["text", "structured-output", "vision", "reasoning", "coding"],
      contextWindow: 1_048_576,
    },
    {
      modelId: "gemini-2.5-flash-lite",
      displayName: "Gemini 2.5 Flash-Lite (Free Tier)",
      capabilities: ["text", "structured-output", "coding"],
      contextWindow: 1_048_576,
    },
  ];

  return candidates.map((item) => {
    const blocked = localOnly;
    const configured = Boolean(apiKey);
    const available = !blocked && configured;

    return {
      id: `google:${item.modelId}`,
      modelId: item.modelId,
      displayName: item.displayName,
      provider: "google",
      locality: "cloud",
      tier: "free-cloud",
      capabilities: item.capabilities,
      contextWindow: item.contextWindow,
      available,
      availabilityStatus: blocked ? "blocked-by-privacy" : configured ? "available" : "unavailable",
      availabilityReason: blocked
        ? "Blocked by local-only privacy mode."
        : configured
          ? "Google Gemini API key configured (free tier is rate-limited)."
          : "Requires GEMINI_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY on server.",
      privacy: "cloud-provider",
      costLabel: "Free tier (rate-limited; subject to provider quota)",
    };
  });
}

async function discoverOpenRouterFreeModels(
  apiKey: string | undefined,
  localOnly: boolean,
  fetchImpl: typeof fetch,
): Promise<ModelDescriptor[]> {
  const blocked = localOnly;
  const configured = Boolean(apiKey);

  if (configured && !blocked) {
    const data = await fetchJsonWithTimeout<OpenRouterModelsResponse>(
      "https://openrouter.ai/api/v1/models",
      fetchImpl,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
      },
    );

    if (data && Array.isArray(data.data)) {
      const freeModels = data.data
        .filter((item) => {
          const id = typeof item.id === "string" ? item.id : "";
          const promptPrice = item.pricing?.prompt;
          const completionPrice = item.pricing?.completion;
          return (
            id.endsWith(":free") &&
            (promptPrice === undefined || Number(promptPrice) === 0) &&
            (completionPrice === undefined || Number(completionPrice) === 0)
          );
        })
        .slice(0, 8);

      if (freeModels.length > 0) {
        return freeModels.map((item) => {
          const modelId = String(item.id);
          const name =
            typeof item.name === "string" && item.name.trim() ? item.name.trim() : modelId;
          const contextWindow =
            typeof item.context_length === "number" && item.context_length > 0
              ? item.context_length
              : 32768;

          return {
            id: `openrouter:${modelId}`,
            modelId,
            displayName: `${name} (OpenRouter Free)`,
            provider: "openrouter",
            locality: "cloud",
            tier: "free-cloud",
            capabilities: ["text", "structured-output", "reasoning", "coding"],
            contextWindow,
            available: true,
            availabilityStatus: "available",
            availabilityReason: "Discovered from OpenRouter free catalogue (:free).",
            privacy: "cloud-provider",
            costLabel: "Free tier (:free route; rate-limited)",
          };
        });
      }
    }
  }

  return [
    {
      id: "openrouter:openrouter/free",
      modelId: "openrouter/free",
      displayName: "OpenRouter Free Auto-Router",
      provider: "openrouter",
      locality: "cloud",
      tier: "free-cloud",
      capabilities: ["text", "structured-output", "reasoning", "coding"],
      contextWindow: 32768,
      available: !blocked && configured,
      availabilityStatus: blocked ? "blocked-by-privacy" : configured ? "available" : "unavailable",
      availabilityReason: blocked
        ? "Blocked by local-only privacy mode."
        : configured
          ? "OpenRouter API key configured for free-tier routing."
          : "Requires OPENROUTER_API_KEY on server.",
      privacy: "cloud-provider",
      costLabel: "Free tier (rate-limited; subject to provider quota)",
    },
  ];
}

function buildPaidCatalog(
  openaiKey: string | undefined,
  localOnly: boolean,
  allowPaidModels: boolean,
): ModelDescriptor[] {
  const configured = Boolean(openaiKey);
  const available = !localOnly && allowPaidModels && configured;

  return [
    {
      id: "openai:gpt-4o-mini",
      modelId: "gpt-4o-mini",
      displayName: "GPT-4o mini (Paid API)",
      provider: "openai",
      locality: "cloud",
      tier: "paid",
      capabilities: ["text", "structured-output", "vision", "coding"],
      contextWindow: 128000,
      available,
      availabilityStatus: localOnly
        ? "blocked-by-privacy"
        : !allowPaidModels
          ? "requires-paid-opt-in"
          : configured
            ? "available"
            : "unavailable",
      availabilityReason: localOnly
        ? "Blocked by local-only privacy mode."
        : !allowPaidModels
          ? "Paid models are disabled by default. Enable explicit paid opt-in to use."
          : configured
            ? "Configured and explicitly authorized for paid inference."
            : "Requires OPENAI_API_KEY on server.",
      privacy: "cloud-provider",
      costLabel: "Paid API (rate configured by user/provider)",
    },
  ];
}

export async function discoverModelCatalog(
  options: CatalogDiscoveryOptions = {},
): Promise<DiscoveredModelCatalog> {
  const localOnly = Boolean(options.localOnly);
  const allowPaidModels = Boolean(options.allowPaidModels);
  const fetchImpl = options.fetchImpl ?? fetch;
  const ollamaBaseUrl = getOllamaBaseUrl(options.env);

  const geminiKey =
    getEnv(options.env, "GEMINI_API_KEY") ?? getEnv(options.env, "GOOGLE_GENERATIVE_AI_API_KEY");
  const openrouterKey = getEnv(options.env, "OPENROUTER_API_KEY");
  const openaiKey = getEnv(options.env, "OPENAI_API_KEY");

  const [ollamaDiscovery, openRouterModels] = await Promise.all([
    discoverOllamaModels(ollamaBaseUrl, fetchImpl),
    discoverOpenRouterFreeModels(openrouterKey, localOnly, fetchImpl),
  ]);

  const googleModels = buildGoogleFreeCatalog(geminiKey, localOnly);
  const paidModels = buildPaidCatalog(openaiKey, localOnly, allowPaidModels);

  return {
    models: [...ollamaDiscovery.models, ...googleModels, ...openRouterModels, ...paidModels],
    ollamaReachable: ollamaDiscovery.reachable,
    ollamaBaseUrl,
    checkedAt: Date.now(),
  };
}

function createLanguageModelForDescriptor(
  descriptor: ModelDescriptor,
  options: CatalogDiscoveryOptions,
): LanguageModel | null {
  const ollamaBaseUrl = getOllamaBaseUrl(options.env);

  if (descriptor.provider === "ollama") {
    const provider = createOllama({
      baseURL: getOllamaApiUrl(ollamaBaseUrl),
    });
    return provider(descriptor.modelId, {
      options: {
        temperature: 0.1,
        num_ctx: 4096,
      },
    });
  }

  if (descriptor.provider === "google") {
    const apiKey =
      getEnv(options.env, "GEMINI_API_KEY") ?? getEnv(options.env, "GOOGLE_GENERATIVE_AI_API_KEY");
    if (!apiKey) return null;
    const provider = createOpenAI({
      baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
      apiKey,
    });
    return provider.chat(descriptor.modelId);
  }

  if (descriptor.provider === "openrouter") {
    const apiKey = getEnv(options.env, "OPENROUTER_API_KEY");
    if (!apiKey) return null;
    const provider = createOpenAI({
      baseURL: "https://openrouter.ai/api/v1",
      apiKey,
      headers: {
        "HTTP-Referer": "https://l-escanor.local",
        "X-Title": "L-Escanor Solar Sovereign",
      },
    });
    return provider.chat(descriptor.modelId);
  }

  if (descriptor.provider === "openai") {
    const apiKey = getEnv(options.env, "OPENAI_API_KEY");
    if (!apiKey) return null;
    const provider = createOpenAI({ apiKey });
    return provider.chat(descriptor.modelId);
  }

  return null;
}

function scoreLocalModelForPromptTools(model: ModelDescriptor): number {
  let score = 0;
  // Prefer non-vision general text models first for structured text tasks.
  if (!model.capabilities.includes("vision")) score += 20;
  // Prefer models comfortably inside the 6 GB VRAM budget.
  if (model.vramEstimateGb === undefined || model.vramEstimateGb <= LOCAL_VRAM_LIMIT_GB) {
    score += 15;
  }
  // Prefer smaller/medium footprints for fast prompt analysis.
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
    .sort((a, b) => scoreLocalModelForPromptTools(b) - scoreLocalModelForPromptTools(a));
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
    const model = createLanguageModelForDescriptor(descriptor, discoveryOptions);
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

function scoreCatalogFit(
  model: ModelDescriptor,
  task: TaskType,
  complexity: TaskComplexity,
  hasImages: boolean,
): number {
  const needed = requiredCapabilityForTask(task, hasImages);
  let score = 0;

  if (model.capabilities.includes(needed)) score += 40;
  if (model.available) score += 30;
  if (model.locality === "local") score += 20;
  if (model.tier === "free-local") score += 15;
  if (model.tier === "free-cloud") score += 10;

  if (complexity === "high" && model.contextWindow >= 32768) {
    score += 8;
  }

  if (
    model.locality === "local" &&
    model.vramEstimateGb !== undefined &&
    model.vramEstimateGb > LOCAL_VRAM_LIMIT_GB
  ) {
    score -= 12;
  }

  return score;
}

export function recommendModelForPrompt(options: {
  prompt: string;
  hasImages?: boolean;
  catalog: DiscoveredModelCatalog;
  prefs: PromptPolicyPreferences;
}): ModelRecommendation {
  const { prompt, hasImages = false, catalog, prefs } = options;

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

  const task = classifyTask(prompt);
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
      scoreCatalogFit(b, task, complexity, hasImages) -
      scoreCatalogFit(a, task, complexity, hasImages),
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
