import { createOllama } from "ai-sdk-ollama";

import type { ModelCapability, ModelDescriptor } from "../l-escanor-model-types";
import { resolveModelPricing } from "../l-escanor-pricing";
import {
  fetchJsonWithTimeout,
  type ModelProviderAdapter,
  type ProviderDiscoveryContext,
  type ProviderDiscoveryResult,
} from "./provider-types.server";

const OLLAMA_DISCOVERY_TIMEOUT_MS = 1500;
const DEFAULT_VRAM_WARN_GB = 5.5;

type OllamaTagsResponse = {
  models?: Array<{
    name?: unknown;
    model?: unknown;
    size?: unknown;
    details?: {
      parameter_size?: unknown;
      quantization_level?: unknown;
      family?: unknown;
    };
  }>;
};

type OllamaPsResponse = {
  models?: Array<{
    name?: unknown;
    model?: unknown;
    size?: unknown;
    size_vram?: unknown;
    context_length?: unknown;
  }>;
};

type OllamaVersionResponse = {
  version?: unknown;
};

export function getOllamaBaseUrl(env: Record<string, string | undefined>): string {
  const raw = env["OLLAMA_BASE_URL"]?.trim();
  const normalized = (raw && raw.length > 0 ? raw : "http://127.0.0.1:11434").replace(/\/+$/, "");
  return normalized.endsWith("/api") ? normalized.slice(0, -4) : normalized;
}

function estimateVramFromBytes(sizeBytes: unknown): number | undefined {
  if (typeof sizeBytes !== "number" || !Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return undefined;
  }
  return Number((sizeBytes / (1024 * 1024 * 1024) + 0.6).toFixed(1));
}

function inferOllamaCapabilities(modelName: string): {
  capabilities: ModelCapability[];
  supportsVision: boolean;
  supportsToolCalling: boolean;
} {
  const lower = modelName.toLowerCase();
  const supportsVision = /(?:vl|vision|llava|moondream|minicpm-v|granite-vision)/i.test(lower);
  const supportsToolCalling = /(?:qwen2\.5|llama3\.|mistral|gemma3|command-r|tool)/i.test(lower);

  const capabilities: ModelCapability[] = ["text", "structured-output", "streaming"];
  if (supportsVision) capabilities.push("vision");
  if (supportsToolCalling) capabilities.push("tool-calling");
  if (/(?:coder|code|deepseek|qwen|llama|mistral|gemma|phi)/i.test(lower)) {
    capabilities.push("coding");
  }
  if (/(?:r1|thinking|reason|qwen|llama|mistral|gemma)/i.test(lower)) {
    capabilities.push("reasoning");
  }

  return {
    capabilities: [...new Set(capabilities)],
    supportsVision,
    supportsToolCalling,
  };
}

export const ollamaProviderAdapter: ModelProviderAdapter = {
  id: "ollama",
  label: "Ollama (Local)",
  locality: "local",

  async discover(context: ProviderDiscoveryContext): Promise<ProviderDiscoveryResult> {
    const baseUrl = getOllamaBaseUrl(context.env);
    const [tagsRes, psRes, versionRes] = await Promise.all([
      fetchJsonWithTimeout<OllamaTagsResponse>(
        `${baseUrl}/api/tags`,
        context.fetchImpl,
        OLLAMA_DISCOVERY_TIMEOUT_MS,
      ),
      fetchJsonWithTimeout<OllamaPsResponse>(
        `${baseUrl}/api/ps`,
        context.fetchImpl,
        OLLAMA_DISCOVERY_TIMEOUT_MS,
      ),
      fetchJsonWithTimeout<OllamaVersionResponse>(
        `${baseUrl}/api/version`,
        context.fetchImpl,
        OLLAMA_DISCOVERY_TIMEOUT_MS,
      ),
    ]);

    if (!tagsRes.ok || !Array.isArray(tagsRes.data.models)) {
      return {
        provider: "ollama",
        status: {
          provider: "ollama",
          label: "Ollama (Local)",
          locality: "local",
          configured: true,
          reachable: false,
          statusLabel: "Offline / Unreachable",
          detail: `Could not reach Ollama at ${baseUrl}. Start Ollama to run local models.`,
        },
        models: [],
      };
    }

    const runningMap = new Map<string, { sizeVram?: number; contextLength?: number }>();
    if (psRes.ok && Array.isArray(psRes.data.models)) {
      for (const item of psRes.data.models) {
        const key =
          typeof item.name === "string"
            ? item.name.trim()
            : typeof item.model === "string"
              ? item.model.trim()
              : "";
        if (!key) continue;
        runningMap.set(key, {
          ...(typeof item.size_vram === "number" && Number.isFinite(item.size_vram)
            ? { sizeVram: item.size_vram }
            : {}),
          ...(typeof item.context_length === "number" && item.context_length > 0
            ? { contextLength: item.context_length }
            : {}),
        });
      }
    }

    const version =
      versionRes.ok && typeof versionRes.data.version === "string"
        ? versionRes.data.version.trim()
        : undefined;

    const models: ModelDescriptor[] = [];

    for (const entry of tagsRes.data.models) {
      const rawName =
        typeof entry.name === "string"
          ? entry.name.trim()
          : typeof entry.model === "string"
            ? entry.model.trim()
            : "";
      if (!rawName) continue;

      const sizeBytes =
        typeof entry.size === "number" && Number.isFinite(entry.size) ? entry.size : undefined;
      const vramEstimateGb = estimateVramFromBytes(sizeBytes);
      const paramSize =
        typeof entry.details?.parameter_size === "string"
          ? entry.details.parameter_size.trim()
          : undefined;
      const quantization =
        typeof entry.details?.quantization_level === "string"
          ? entry.details.quantization_level.trim()
          : undefined;
      const family =
        typeof entry.details?.family === "string" ? entry.details.family.trim() : undefined;

      const runningInfo = runningMap.get(rawName);
      const running = Boolean(runningInfo);
      const inferred = inferOllamaCapabilities(rawName);
      const fits6Gb = vramEstimateGb === undefined || vramEstimateGb <= DEFAULT_VRAM_WARN_GB;

      models.push({
        id: `ollama:${rawName}`,
        modelId: rawName,
        displayName: `${rawName} (Ollama)`,
        provider: "ollama",
        locality: "local",
        tier: "free-local",
        capabilities: inferred.capabilities,
        supportsVision: inferred.supportsVision,
        supportsToolCalling: inferred.supportsToolCalling,
        supportsStreaming: true,
        contextWindow: runningInfo?.contextLength ?? 8192,
        ...(paramSize ? { parameterSizeLabel: paramSize } : {}),
        ...(quantization ? { quantization } : {}),
        ...(family ? { family } : {}),
        ...(sizeBytes !== undefined ? { sizeBytes } : {}),
        ...(vramEstimateGb !== undefined ? { vramEstimateGb } : {}),
        running,
        ...(runningInfo?.sizeVram !== undefined ? { runningVramBytes: runningInfo.sizeVram } : {}),
        available: true,
        availabilityStatus: "available",
        availabilityReason: running
          ? "Installed and currently loaded in Ollama memory."
          : fits6Gb
            ? "Installed locally in Ollama and fits within 6 GB VRAM budget."
            : `Installed locally in Ollama (~${vramEstimateGb} GB est. footprint; may offload to system RAM on 6 GB VRAM).`,
        privacy: "local-only",
        costLabel: "$0.00 API fee (local compute & electricity excluded)",
        pricing: resolveModelPricing({
          provider: "ollama",
          modelId: rawName,
          tier: "free-local",
        }),
      });
    }

    return {
      provider: "ollama",
      status: {
        provider: "ollama",
        label: "Ollama (Local)",
        locality: "local",
        configured: true,
        reachable: true,
        statusLabel: models.length > 0 ? "Online" : "Online (No models installed)",
        detail:
          models.length > 0
            ? `${models.length} local model${models.length === 1 ? "" : "s"} discovered${runningMap.size > 0 ? `, ${runningMap.size} running` : ""}.`
            : "Ollama is running, but no models are installed yet.",
        ...(version ? { version } : {}),
        runningModelsCount: runningMap.size,
      },
      models,
    };
  },

  createLanguageModel(descriptor, context, options) {
    if (descriptor.provider !== "ollama") return null;
    const baseUrl = getOllamaBaseUrl(context.env);
    // ai-sdk-ollama / ollama-js appends /api/<endpoint> internally, so pass the root host URL.
    const provider = createOllama({
      baseURL: baseUrl,
    });

    return provider(descriptor.modelId, {
      options: {
        ...(options?.temperature !== undefined ? { temperature: options.temperature } : {}),
        num_ctx: options?.numCtx ?? 8192,
      },
    });
  },
};
