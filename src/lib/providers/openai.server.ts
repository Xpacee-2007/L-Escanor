import { createOpenAI } from "@ai-sdk/openai";

import type { ModelDescriptor } from "../l-escanor-model-types";
import { resolveModelPricing } from "../l-escanor-pricing";
import type {
  ModelProviderAdapter,
  ProviderDiscoveryContext,
  ProviderDiscoveryResult,
} from "./provider-types.server";

function getOpenAiApiKey(env: Record<string, string | undefined>): string | undefined {
  const raw = env["OPENAI_API_KEY"]?.trim();
  return raw && raw.length > 0 ? raw : undefined;
}

export const openAiProviderAdapter: ModelProviderAdapter = {
  id: "openai",
  label: "OpenAI (Paid)",
  locality: "cloud",

  async discover(context: ProviderDiscoveryContext): Promise<ProviderDiscoveryResult> {
    const apiKey = getOpenAiApiKey(context.env);
    const configured = Boolean(apiKey);
    const blocked = context.localOnly;
    const available = !blocked && context.allowPaidModels && configured;

    const models: ModelDescriptor[] = [
      {
        id: "openai:gpt-4o-mini",
        modelId: "gpt-4o-mini",
        displayName: "GPT-4o mini (Paid API)",
        provider: "openai",
        locality: "cloud",
        tier: "paid",
        capabilities: [
          "text",
          "structured-output",
          "vision",
          "coding",
          "tool-calling",
          "streaming",
        ],
        supportsVision: true,
        supportsToolCalling: true,
        supportsStreaming: true,
        contextWindow: 128_000,
        available,
        availabilityStatus: blocked
          ? "blocked-by-privacy"
          : !context.allowPaidModels
            ? "requires-paid-opt-in"
            : configured
              ? "available"
              : "unavailable",
        availabilityReason: blocked
          ? "Blocked by local-only privacy mode."
          : !context.allowPaidModels
            ? "Paid models are disabled by default. Enable explicit paid opt-in to use."
            : configured
              ? "Configured and explicitly authorized for paid inference."
              : "Requires OPENAI_API_KEY on server.",
        privacy: "cloud-provider",
        costLabel: "Paid API (rate unknown without verified billing config)",
        pricing: resolveModelPricing({
          provider: "openai",
          modelId: "gpt-4o-mini",
          tier: "paid",
        }),
      },
    ];

    return {
      provider: "openai",
      status: {
        provider: "openai",
        label: "OpenAI (Paid)",
        locality: "cloud",
        configured,
        reachable: available,
        statusLabel: blocked
          ? "Blocked (Local-Only)"
          : !context.allowPaidModels
            ? "Disabled (Paid Opt-In Off)"
            : configured
              ? "Authorized (Paid)"
              : "Not Configured",
        detail: !context.allowPaidModels
          ? "Paid models remain disabled unless explicitly enabled."
          : configured
            ? "Server key present and paid usage enabled."
            : "Set OPENAI_API_KEY in local server .env if you want paid fallback.",
      },
      models,
    };
  },

  createLanguageModel(descriptor, context) {
    if (descriptor.provider !== "openai") return null;
    if (context.localOnly || !context.allowPaidModels) return null;

    const apiKey = getOpenAiApiKey(context.env);
    if (!apiKey) return null;

    const provider = createOpenAI({ apiKey });
    return provider.chat(descriptor.modelId);
  },
};
