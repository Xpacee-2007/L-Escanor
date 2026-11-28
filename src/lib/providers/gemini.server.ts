import { createOpenAI } from "@ai-sdk/openai";

import type { ModelCapability, ModelDescriptor, ModelPricingTier } from "../l-escanor-model-types";
import { resolveModelPricing } from "../l-escanor-pricing";
import type {
  ModelProviderAdapter,
  ProviderDiscoveryContext,
  ProviderDiscoveryResult,
} from "./provider-types.server";

type GeminiModelSpec = {
  modelId: string;
  displayName: string;
  tier: ModelPricingTier;
  capabilities: ModelCapability[];
  supportsVision: boolean;
  supportsToolCalling: boolean;
  contextWindow: number;
  rateLimitInfo: string;
};

// Do not assume every Gemini model is included in the free tier.
const GEMINI_CATALOG: GeminiModelSpec[] = [
  {
    modelId: "gemini-2.5-flash",
    displayName: "Gemini 2.5 Flash (Free Tier)",
    tier: "free-cloud",
    capabilities: [
      "text",
      "structured-output",
      "vision",
      "reasoning",
      "coding",
      "tool-calling",
      "streaming",
    ],
    supportsVision: true,
    supportsToolCalling: true,
    contextWindow: 1_048_576,
    rateLimitInfo: "Free tier subject to Google AI Studio RPM/TPM/RPD quotas.",
  },
  {
    modelId: "gemini-2.5-flash-lite",
    displayName: "Gemini 2.5 Flash-Lite (Free Tier)",
    tier: "free-cloud",
    capabilities: ["text", "structured-output", "vision", "coding", "tool-calling", "streaming"],
    supportsVision: true,
    supportsToolCalling: true,
    contextWindow: 1_048_576,
    rateLimitInfo: "Free tier subject to Google AI Studio RPM/TPM/RPD quotas.",
  },
  {
    modelId: "gemini-2.5-pro",
    displayName: "Gemini 2.5 Pro (Paid / Billing Tier)",
    tier: "paid",
    capabilities: [
      "text",
      "structured-output",
      "vision",
      "reasoning",
      "coding",
      "tool-calling",
      "streaming",
    ],
    supportsVision: true,
    supportsToolCalling: true,
    contextWindow: 1_048_576,
    rateLimitInfo: "Not assumed free; requires paid billing authorization.",
  },
];

function getGeminiApiKey(env: Record<string, string | undefined>): string | undefined {
  const raw = env["GEMINI_API_KEY"]?.trim() || env["GOOGLE_GENERATIVE_AI_API_KEY"]?.trim();
  return raw && raw.length > 0 ? raw : undefined;
}

export const geminiProviderAdapter: ModelProviderAdapter = {
  id: "google",
  label: "Google Gemini API",
  locality: "cloud",

  async discover(context: ProviderDiscoveryContext): Promise<ProviderDiscoveryResult> {
    const apiKey = getGeminiApiKey(context.env);
    const configured = Boolean(apiKey);
    const blocked = context.localOnly;

    const models: ModelDescriptor[] = GEMINI_CATALOG.map((spec) => {
      const isPaid = spec.tier === "paid";
      const available = !blocked && configured && (!isPaid || context.allowPaidModels);

      const availabilityStatus = blocked
        ? "blocked-by-privacy"
        : isPaid && !context.allowPaidModels
          ? "requires-paid-opt-in"
          : configured
            ? "available"
            : "unavailable";

      const availabilityReason = blocked
        ? "Blocked by local-only privacy mode."
        : isPaid && !context.allowPaidModels
          ? "Paid tier model disabled by default. Enable explicit paid opt-in to use."
          : configured
            ? "Server Gemini API key configured. Request content is sent to Google Gemini."
            : "Missing GEMINI_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY on server.";

      return {
        id: `google:${spec.modelId}`,
        modelId: spec.modelId,
        displayName: spec.displayName,
        provider: "google",
        locality: "cloud",
        tier: spec.tier,
        capabilities: spec.capabilities,
        supportsVision: spec.supportsVision,
        supportsToolCalling: spec.supportsToolCalling,
        supportsStreaming: true,
        contextWindow: spec.contextWindow,
        available,
        availabilityStatus,
        availabilityReason,
        privacy: "cloud-provider",
        costLabel:
          spec.tier === "free-cloud"
            ? "Free tier (rate-limited; $0 within provider quota)"
            : "Paid API tier (unknown account billing rate)",
        rateLimitInfo: spec.rateLimitInfo,
        pricing: resolveModelPricing({
          provider: "google",
          modelId: spec.modelId,
          tier: spec.tier,
        }),
      };
    });

    return {
      provider: "google",
      status: {
        provider: "google",
        label: "Google Gemini API",
        locality: "cloud",
        configured,
        reachable: configured && !blocked,
        statusLabel: blocked
          ? "Blocked (Local-Only)"
          : configured
            ? "Configured (Free Tier Eligible)"
            : "Not Configured",
        detail: blocked
          ? "Cloud transmission disabled while local-only privacy mode is enabled."
          : configured
            ? "Server key detected; free-tier models eligible subject to Google quota limits."
            : "Set GEMINI_API_KEY in your local server .env file to enable free-tier Gemini models.",
      },
      models,
    };
  },

  createLanguageModel(descriptor, context) {
    if (descriptor.provider !== "google") return null;
    if (context.localOnly) return null;
    if (descriptor.tier === "paid" && !context.allowPaidModels) return null;

    const apiKey = getGeminiApiKey(context.env);
    if (!apiKey) return null;

    const provider = createOpenAI({
      baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/",
      apiKey,
    });
    return provider.chat(descriptor.modelId);
  },
};
