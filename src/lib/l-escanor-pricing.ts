import type { ModelDescriptor, ModelPricingTier, ModelProviderId } from "./l-escanor-model-types";

export type PricingClassification = "free-local" | "free-cloud" | "paid" | "unknown";

export type PricingConfidence = "verified" | "provider-metadata" | "estimated" | "unknown";

export type ModelPricingSpec = {
  inputPricePerMillion: number | null;
  outputPricePerMillion: number | null;
  cachedInputPricePerMillion: number | null;
  additionalChargeUsd?: number | null;
  currency: "USD";
  pricingSource: string;
  lastVerifiedDate: string | null;
  pricingVersion: string;
  confidence: PricingConfidence;
  classification: PricingClassification;
  operatingCostDisclaimer?: string;
};

export type CostCalculationStatus =
  "free-local" | "free-within-quota" | "known" | "estimated" | "unknown";

export type CalculatedModelCost = {
  totalCostUsd: number | null;
  inputCostUsd: number | null;
  cachedInputCostUsd: number | null;
  outputCostUsd: number | null;
  additionalChargeUsd: number | null;
  status: CostCalculationStatus;
  classification: PricingClassification;
  calculationMethod: string;
  pricingVersion: string;
  pricingSource: string;
  lastVerifiedDate: string | null;
  operatingCostNote?: string;
  unknownReason?: string;
};

const STATIC_PRICING_VERSION = "escanor-pricing-v1";
const STATIC_VERIFIED_DATE = "2026-11-28";

const LOCAL_OPERATING_DISCLAIMER =
  "Zero API-provider fee; local electricity, hardware compute, and cooling costs are not included.";

/**
 * Look up pricing metadata for a model descriptor.
 * Uses verified live provider pricing when present (e.g. OpenRouter /api/v1/models),
 * separates local API fees ($0) from hardware operating cost, and NEVER labels unknown pricing as free.
 */
export function resolveModelPricing(options: {
  provider: ModelProviderId | "deterministic" | "unknown";
  modelId: string;
  tier?: ModelPricingTier | undefined;
  descriptorPricing?: ModelPricingSpec | undefined;
  customRates?: {
    inputPricePerMillion?: number;
    outputPricePerMillion?: number;
    cachedInputPricePerMillion?: number;
    additionalChargeUsd?: number;
    source?: string;
  };
}): ModelPricingSpec {
  const { provider, modelId, tier, descriptorPricing, customRates } = options;

  if (
    customRates &&
    typeof customRates.inputPricePerMillion === "number" &&
    Number.isFinite(customRates.inputPricePerMillion) &&
    customRates.inputPricePerMillion >= 0 &&
    typeof customRates.outputPricePerMillion === "number" &&
    Number.isFinite(customRates.outputPricePerMillion) &&
    customRates.outputPricePerMillion >= 0
  ) {
    const cachedRate =
      typeof customRates.cachedInputPricePerMillion === "number" &&
      Number.isFinite(customRates.cachedInputPricePerMillion) &&
      customRates.cachedInputPricePerMillion >= 0
        ? customRates.cachedInputPricePerMillion
        : null;
    const isZero =
      customRates.inputPricePerMillion === 0 &&
      customRates.outputPricePerMillion === 0 &&
      (cachedRate === null || cachedRate === 0) &&
      (!customRates.additionalChargeUsd || customRates.additionalChargeUsd === 0);

    return {
      inputPricePerMillion: customRates.inputPricePerMillion,
      outputPricePerMillion: customRates.outputPricePerMillion,
      cachedInputPricePerMillion: cachedRate,
      ...(typeof customRates.additionalChargeUsd === "number"
        ? { additionalChargeUsd: customRates.additionalChargeUsd }
        : {}),
      currency: "USD",
      pricingSource: customRates.source ?? "User-configured pricing rate",
      lastVerifiedDate: STATIC_VERIFIED_DATE,
      pricingVersion: `${STATIC_PRICING_VERSION}:custom`,
      confidence: "verified",
      classification: isZero ? (provider === "ollama" ? "free-local" : "free-cloud") : "paid",
    };
  }

  if (descriptorPricing) {
    return descriptorPricing;
  }

  if (provider === "deterministic" || modelId.startsWith("deterministic:")) {
    return {
      inputPricePerMillion: 0,
      outputPricePerMillion: 0,
      cachedInputPricePerMillion: 0,
      currency: "USD",
      pricingSource: "Deterministic local solver (no AI provider call)",
      lastVerifiedDate: STATIC_VERIFIED_DATE,
      pricingVersion: `${STATIC_PRICING_VERSION}:l0`,
      confidence: "verified",
      classification: "free-local",
      operatingCostDisclaimer: "Runs locally in application code with zero API charge.",
    };
  }

  if (provider === "ollama") {
    return {
      inputPricePerMillion: 0,
      outputPricePerMillion: 0,
      cachedInputPricePerMillion: 0,
      currency: "USD",
      pricingSource: "Local Ollama runtime",
      lastVerifiedDate: STATIC_VERIFIED_DATE,
      pricingVersion: `${STATIC_PRICING_VERSION}:ollama`,
      confidence: "verified",
      classification: "free-local",
      operatingCostDisclaimer: LOCAL_OPERATING_DISCLAIMER,
    };
  }

  if (provider === "google") {
    if (
      tier === "free-cloud" ||
      modelId === "gemini-2.5-flash" ||
      modelId === "gemini-2.5-flash-lite"
    ) {
      return {
        inputPricePerMillion: 0,
        outputPricePerMillion: 0,
        cachedInputPricePerMillion: 0,
        currency: "USD",
        pricingSource: "Google Gemini Developer API free tier (rate-limited quota)",
        lastVerifiedDate: STATIC_VERIFIED_DATE,
        pricingVersion: `${STATIC_PRICING_VERSION}:gemini-free`,
        confidence: "provider-metadata",
        classification: "free-cloud",
      };
    }

    return {
      inputPricePerMillion: null,
      outputPricePerMillion: null,
      cachedInputPricePerMillion: null,
      currency: "USD",
      pricingSource:
        "Paid Google Gemini tier (exact account billing rates not dynamically queried)",
      lastVerifiedDate: null,
      pricingVersion: `${STATIC_PRICING_VERSION}:gemini-paid-unknown`,
      confidence: "unknown",
      classification: "paid",
    };
  }

  if (provider === "openrouter") {
    if (tier === "free-cloud" && (modelId.endsWith(":free") || modelId === "openrouter/free")) {
      return {
        inputPricePerMillion: 0,
        outputPricePerMillion: 0,
        cachedInputPricePerMillion: 0,
        currency: "USD",
        pricingSource: "OpenRouter free-tier catalogue ($0 prompt/completion verified)",
        lastVerifiedDate: STATIC_VERIFIED_DATE,
        pricingVersion: `${STATIC_PRICING_VERSION}:openrouter-free`,
        confidence: "provider-metadata",
        classification: "free-cloud",
      };
    }

    return {
      inputPricePerMillion: null,
      outputPricePerMillion: null,
      cachedInputPricePerMillion: null,
      currency: "USD",
      pricingSource: "OpenRouter dynamic pricing unavailable without live catalogue metadata",
      lastVerifiedDate: null,
      pricingVersion: `${STATIC_PRICING_VERSION}:openrouter-unknown`,
      confidence: "unknown",
      classification: tier === "paid" ? "paid" : "unknown",
    };
  }

  if (provider === "openai") {
    return {
      inputPricePerMillion: null,
      outputPricePerMillion: null,
      cachedInputPricePerMillion: null,
      currency: "USD",
      pricingSource:
        "OpenAI paid API (per-model billing rate must be verified from account or custom pricing config)",
      lastVerifiedDate: null,
      pricingVersion: `${STATIC_PRICING_VERSION}:openai-unknown`,
      confidence: "unknown",
      classification: "paid",
    };
  }

  return {
    inputPricePerMillion: null,
    outputPricePerMillion: null,
    cachedInputPricePerMillion: null,
    currency: "USD",
    pricingSource: "Pricing unavailable",
    lastVerifiedDate: null,
    pricingVersion: `${STATIC_PRICING_VERSION}:unknown`,
    confidence: "unknown",
    classification: "unknown",
  };
}

export function resolveDescriptorPricing(
  descriptor: Pick<ModelDescriptor, "provider" | "modelId" | "tier" | "pricing">,
): ModelPricingSpec {
  return resolveModelPricing({
    provider: descriptor.provider,
    modelId: descriptor.modelId,
    tier: descriptor.tier,
    descriptorPricing: descriptor.pricing,
  });
}

function roundUsd(value: number): number {
  return Number(value.toFixed(8));
}

/**
 * Computes request cost cleanly from token usage and verified pricing.
 * Missing pricing or incomplete token counts never silently become $0.00 paid cost —
 * they return `totalCostUsd: null` and `status: "unknown"`.
 */
export function calculateModelRequestCost(options: {
  pricing: ModelPricingSpec;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens?: number | null;
  usageIsActual: boolean;
}): CalculatedModelCost {
  const { pricing, inputTokens, outputTokens, cachedInputTokens = null, usageIsActual } = options;

  if (pricing.classification === "free-local") {
    return {
      totalCostUsd: 0,
      inputCostUsd: 0,
      cachedInputCostUsd: 0,
      outputCostUsd: 0,
      additionalChargeUsd: 0,
      status: "free-local",
      classification: "free-local",
      calculationMethod: "Local execution ($0.00 API charge)",
      pricingVersion: pricing.pricingVersion,
      pricingSource: pricing.pricingSource,
      lastVerifiedDate: pricing.lastVerifiedDate,
      ...(pricing.operatingCostDisclaimer
        ? { operatingCostNote: pricing.operatingCostDisclaimer }
        : {}),
    };
  }

  if (pricing.classification === "free-cloud") {
    return {
      totalCostUsd: 0,
      inputCostUsd: 0,
      cachedInputCostUsd: 0,
      outputCostUsd: 0,
      additionalChargeUsd: 0,
      status: "free-within-quota",
      classification: "free-cloud",
      calculationMethod: "Free-tier cloud allowance ($0.00 API charge within provider quota)",
      pricingVersion: pricing.pricingVersion,
      pricingSource: pricing.pricingSource,
      lastVerifiedDate: pricing.lastVerifiedDate,
    };
  }

  if (
    pricing.classification === "unknown" ||
    pricing.confidence === "unknown" ||
    pricing.inputPricePerMillion === null ||
    pricing.outputPricePerMillion === null ||
    !Number.isFinite(pricing.inputPricePerMillion) ||
    !Number.isFinite(pricing.outputPricePerMillion)
  ) {
    return {
      totalCostUsd: null,
      inputCostUsd: null,
      cachedInputCostUsd: null,
      outputCostUsd: null,
      additionalChargeUsd: null,
      status: "unknown",
      classification: pricing.classification,
      calculationMethod: "Pricing unavailable — cannot verify USD cost",
      pricingVersion: pricing.pricingVersion,
      pricingSource: pricing.pricingSource,
      lastVerifiedDate: pricing.lastVerifiedDate,
      unknownReason:
        "Missing verifiable provider rate for this model. Unknown pricing is never treated as free.",
    };
  }

  if (
    inputTokens === null ||
    outputTokens === null ||
    !Number.isFinite(inputTokens) ||
    !Number.isFinite(outputTokens) ||
    inputTokens < 0 ||
    outputTokens < 0
  ) {
    return {
      totalCostUsd: null,
      inputCostUsd: null,
      cachedInputCostUsd: null,
      outputCostUsd: null,
      additionalChargeUsd: null,
      status: "unknown",
      classification: pricing.classification,
      calculationMethod: "Incomplete token usage — cannot compute cost",
      pricingVersion: pricing.pricingVersion,
      pricingSource: pricing.pricingSource,
      lastVerifiedDate: pricing.lastVerifiedDate,
      unknownReason: "Both input and output token counts are required to calculate paid API cost.",
    };
  }

  const safeCached =
    typeof cachedInputTokens === "number" &&
    Number.isFinite(cachedInputTokens) &&
    cachedInputTokens > 0
      ? Math.min(cachedInputTokens, inputTokens)
      : 0;
  const nonCachedInput = Math.max(0, inputTokens - safeCached);

  const inputCostUsd = roundUsd((nonCachedInput / 1_000_000) * pricing.inputPricePerMillion);
  const cachedRate = pricing.cachedInputPricePerMillion ?? pricing.inputPricePerMillion;
  const cachedInputCostUsd = safeCached > 0 ? roundUsd((safeCached / 1_000_000) * cachedRate) : 0;
  const outputCostUsd = roundUsd((outputTokens / 1_000_000) * pricing.outputPricePerMillion);
  const additionalChargeUsd =
    typeof pricing.additionalChargeUsd === "number" &&
    Number.isFinite(pricing.additionalChargeUsd) &&
    pricing.additionalChargeUsd > 0
      ? roundUsd(pricing.additionalChargeUsd)
      : 0;

  const totalCostUsd = roundUsd(
    inputCostUsd + cachedInputCostUsd + outputCostUsd + additionalChargeUsd,
  );

  return {
    totalCostUsd,
    inputCostUsd,
    cachedInputCostUsd,
    outputCostUsd,
    additionalChargeUsd,
    status: usageIsActual && pricing.confidence === "verified" ? "known" : "estimated",
    classification: pricing.classification,
    calculationMethod:
      safeCached > 0
        ? "((nonCachedInput/1M)*inRate) + ((cachedInput/1M)*cachedRate) + ((output/1M)*outRate)"
        : "((input/1M)*inRate) + ((output/1M)*outRate)",
    pricingVersion: pricing.pricingVersion,
    pricingSource: pricing.pricingSource,
    lastVerifiedDate: pricing.lastVerifiedDate,
  };
}
