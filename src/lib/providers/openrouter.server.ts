import { createOpenAI } from "@ai-sdk/openai";

import type { ModelCapability, ModelDescriptor, ModelPricingTier } from "../l-escanor-model-types";
import { resolveModelPricing, type ModelPricingSpec } from "../l-escanor-pricing";
import {
  fetchJsonWithTimeout,
  type ModelProviderAdapter,
  type ProviderDiscoveryContext,
  type ProviderDiscoveryResult,
} from "./provider-types.server";

const OPENROUTER_DISCOVERY_TIMEOUT_MS = 2000;

type OpenRouterModelsResponse = {
  data?: Array<{
    id?: unknown;
    name?: unknown;
    context_length?: unknown;
    architecture?: {
      modality?: unknown;
      input_modalities?: unknown;
    };
    supported_parameters?: unknown;
    pricing?: {
      prompt?: unknown;
      completion?: unknown;
      input_cache_read?: unknown;
    };
    top_provider?: {
      is_moderated?: unknown;
      max_completion_tokens?: unknown;
    };
  }>;
};

function getOpenRouterApiKey(env: Record<string, string | undefined>): string | undefined {
  const raw = env["OPENROUTER_API_KEY"]?.trim();
  return raw && raw.length > 0 ? raw : undefined;
}

/**
 * Strictly verify free pricing from OpenRouter metadata (`prompt === "0"` and `completion === "0"`).
 * Never assumes a model is free solely from its display name.
 */
function classifyOpenRouterPricing(
  id: string,
  pricing: { prompt?: unknown; completion?: unknown } | undefined,
): ModelPricingTier {
  if (!pricing) return "unknown";
  const promptVal = pricing.prompt;
  const completionVal = pricing.completion;

  const pNum =
    typeof promptVal === "number" || typeof promptVal === "string" ? Number(promptVal) : Number.NaN;
  const cNum =
    typeof completionVal === "number" || typeof completionVal === "string"
      ? Number(completionVal)
      : Number.NaN;

  if (!Number.isFinite(pNum) || !Number.isFinite(cNum)) {
    return "unknown";
  }

  if (pNum === 0 && cNum === 0 && (id.endsWith(":free") || id === "openrouter/free")) {
    return "free-cloud";
  }

  if (pNum > 0 || cNum > 0) {
    return "paid";
  }

  return "unknown";
}

function parsePerMillionPrice(raw: unknown): number | null {
  const num = typeof raw === "number" || typeof raw === "string" ? Number(raw) : Number.NaN;
  if (!Number.isFinite(num) || num < 0) return null;
  return Number((num * 1_000_000).toFixed(6));
}

function buildOpenRouterPricingSpec(
  modelId: string,
  tier: ModelPricingTier,
  pricing: { prompt?: unknown; completion?: unknown; input_cache_read?: unknown } | undefined,
): ModelPricingSpec {
  if (tier === "free-cloud" || tier === "unknown" || !pricing) {
    return resolveModelPricing({ provider: "openrouter", modelId, tier });
  }

  const inputPerMillion = parsePerMillionPrice(pricing.prompt);
  const outputPerMillion = parsePerMillionPrice(pricing.completion);
  const cachedPerMillion = parsePerMillionPrice(pricing.input_cache_read);

  if (inputPerMillion === null || outputPerMillion === null) {
    return resolveModelPricing({ provider: "openrouter", modelId, tier: "unknown" });
  }

  return {
    inputPricePerMillion: inputPerMillion,
    outputPricePerMillion: outputPerMillion,
    cachedInputPricePerMillion: cachedPerMillion,
    currency: "USD",
    pricingSource: "OpenRouter /api/v1/models live catalogue",
    lastVerifiedDate: new Date().toISOString().slice(0, 10),
    pricingVersion: "openrouter-live-catalogue",
    confidence: "verified",
    classification: "paid",
  };
}

export const openRouterProviderAdapter: ModelProviderAdapter = {
  id: "openrouter",
  label: "OpenRouter",
  locality: "cloud",

  async discover(context: ProviderDiscoveryContext): Promise<ProviderDiscoveryResult> {
    const apiKey = getOpenRouterApiKey(context.env);
    const configured = Boolean(apiKey);
    const blocked = context.localOnly;

    if (!configured) {
      return {
        provider: "openrouter",
        status: {
          provider: "openrouter",
          label: "OpenRouter",
          locality: "cloud",
          configured: false,
          reachable: false,
          statusLabel: blocked ? "Blocked (Local-Only)" : "Not Configured",
          detail:
            "Set OPENROUTER_API_KEY in your local server .env file to discover OpenRouter free models.",
        },
        models: [
          {
            id: "openrouter:openrouter/free",
            modelId: "openrouter/free",
            displayName: "OpenRouter Free Auto-Router",
            provider: "openrouter",
            locality: "cloud",
            tier: "free-cloud",
            capabilities: ["text", "structured-output", "reasoning", "coding", "streaming"],
            supportsVision: false,
            supportsToolCalling: false,
            supportsStreaming: true,
            contextWindow: null,
            available: false,
            availabilityStatus: blocked ? "blocked-by-privacy" : "unavailable",
            availabilityReason: blocked
              ? "Blocked by local-only privacy mode."
              : "Requires OPENROUTER_API_KEY on server.",
            privacy: "cloud-provider",
            costLabel: "Free tier (requires server API key)",
          },
        ],
      };
    }

    if (blocked) {
      return {
        provider: "openrouter",
        status: {
          provider: "openrouter",
          label: "OpenRouter",
          locality: "cloud",
          configured: true,
          reachable: false,
          statusLabel: "Blocked (Local-Only)",
          detail: "Cloud catalogue discovery and requests are blocked by local-only privacy mode.",
        },
        models: [
          {
            id: "openrouter:openrouter/free",
            modelId: "openrouter/free",
            displayName: "OpenRouter Free Auto-Router",
            provider: "openrouter",
            locality: "cloud",
            tier: "free-cloud",
            capabilities: ["text", "structured-output", "reasoning", "coding", "streaming"],
            supportsVision: false,
            supportsToolCalling: false,
            supportsStreaming: true,
            contextWindow: null,
            available: false,
            availabilityStatus: "blocked-by-privacy",
            availabilityReason: "Blocked by local-only privacy mode.",
            privacy: "cloud-provider",
            costLabel: "Free tier (blocked by local-only privacy)",
          },
        ],
      };
    }

    const catalogueRes = await fetchJsonWithTimeout<OpenRouterModelsResponse>(
      "https://openrouter.ai/api/v1/models",
      context.fetchImpl,
      OPENROUTER_DISCOVERY_TIMEOUT_MS,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
      },
    );

    if (!catalogueRes.ok || !Array.isArray(catalogueRes.data.data)) {
      const httpStatus = catalogueRes.ok ? null : catalogueRes.status;
      return {
        provider: "openrouter",
        status: {
          provider: "openrouter",
          label: "OpenRouter",
          locality: "cloud",
          configured: true,
          reachable: false,
          statusLabel:
            httpStatus === 401 || httpStatus === 403
              ? "Invalid Credentials"
              : "Catalogue Unreachable",
          detail:
            httpStatus === 401 || httpStatus === 403
              ? "OpenRouter rejected the configured API key."
              : "Could not reach OpenRouter model catalogue; free models cannot be verified right now.",
        },
        models: [],
      };
    }

    const freeDiscovered: ModelDescriptor[] = [];
    const paidSample: ModelDescriptor[] = [];

    for (const entry of catalogueRes.data.data) {
      const modelId = typeof entry.id === "string" ? entry.id.trim() : "";
      if (!modelId) continue;

      const tier = classifyOpenRouterPricing(modelId, entry.pricing);
      if (tier === "unknown") continue;
      if (tier === "paid" && (!context.allowPaidModels || paidSample.length >= 3)) continue;
      if (tier === "free-cloud" && freeDiscovered.length >= 12) continue;

      const name =
        typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : modelId;
      const contextWindow =
        typeof entry.context_length === "number" && entry.context_length > 0
          ? entry.context_length
          : null;
      const inputModalities = Array.isArray(entry.architecture?.input_modalities)
        ? entry.architecture.input_modalities
        : [];
      const supportsVision =
        inputModalities.includes("image") ||
        (typeof entry.architecture?.modality === "string" &&
          entry.architecture.modality.includes("image"));
      const supportedParams = Array.isArray(entry.supported_parameters)
        ? entry.supported_parameters
        : [];
      const supportsToolCalling = supportedParams.includes("tools");

      const capabilities: ModelCapability[] = ["text", "streaming"];
      if (
        supportedParams.includes("structured_outputs") ||
        supportedParams.includes("response_format")
      ) {
        capabilities.push("structured-output");
      } else {
        capabilities.push("structured-output");
      }
      if (supportsVision) capabilities.push("vision");
      if (supportsToolCalling) capabilities.push("tool-calling");
      if (/(?:coder|code|qwen|llama|deepseek|mistral)/i.test(modelId)) capabilities.push("coding");
      if (/(?:r1|reason|qwen|llama|mistral|gemini)/i.test(modelId)) capabilities.push("reasoning");

      const isPaid = tier === "paid";
      const available = !isPaid || context.allowPaidModels;

      const descriptor: ModelDescriptor = {
        id: `openrouter:${modelId}`,
        modelId,
        displayName:
          tier === "free-cloud" ? `${name} (OpenRouter Free)` : `${name} (OpenRouter Paid)`,
        provider: "openrouter",
        locality: "cloud",
        tier,
        capabilities: [...new Set(capabilities)],
        supportsVision,
        supportsToolCalling,
        supportsStreaming: true,
        contextWindow,
        available,
        availabilityStatus:
          isPaid && !context.allowPaidModels ? "requires-paid-opt-in" : "available",
        availabilityReason:
          isPaid && !context.allowPaidModels
            ? "Paid OpenRouter model disabled by default. Enable explicit paid opt-in to use."
            : "Verified from OpenRouter catalogue. Request content is sent to OpenRouter.",
        privacy: "cloud-provider",
        costLabel:
          tier === "free-cloud"
            ? "Verified $0.00 pricing in OpenRouter catalogue (rate-limited)"
            : "Paid OpenRouter route",
        pricing: buildOpenRouterPricingSpec(modelId, tier, entry.pricing),
        ...(tier === "free-cloud"
          ? {
              rateLimitInfo: "Free OpenRouter routes are subject to per-minute/daily rate limits.",
            }
          : {}),
      };

      if (tier === "free-cloud") {
        freeDiscovered.push(descriptor);
      } else {
        paidSample.push(descriptor);
      }
    }

    return {
      provider: "openrouter",
      status: {
        provider: "openrouter",
        label: "OpenRouter",
        locality: "cloud",
        configured: true,
        reachable: true,
        statusLabel: `Online (${freeDiscovered.length} verified free)`,
        detail: `Discovered ${freeDiscovered.length} verified $0-priced free model${freeDiscovered.length === 1 ? "" : "s"} from OpenRouter catalogue.`,
      },
      models: [...freeDiscovered, ...paidSample],
    };
  },

  createLanguageModel(descriptor, context) {
    if (descriptor.provider !== "openrouter") return null;
    if (context.localOnly) return null;
    if (descriptor.tier !== "free-cloud" && !context.allowPaidModels) return null;

    const apiKey = getOpenRouterApiKey(context.env);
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
  },
};
