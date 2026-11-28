export type ModelProviderId = "ollama" | "google" | "openrouter" | "openai";

export type ModelLocality = "local" | "cloud";

export type ModelPricingTier = "free-local" | "free-cloud" | "paid" | "unknown";

export type ModelCapability = "text" | "structured-output" | "vision" | "reasoning" | "coding";

export type ModelAvailabilityStatus =
  "available" | "unavailable" | "blocked-by-privacy" | "requires-paid-opt-in";

export type ModelDescriptor = {
  id: string;
  modelId: string;
  displayName: string;
  provider: ModelProviderId;
  locality: ModelLocality;
  tier: ModelPricingTier;
  capabilities: ModelCapability[];
  contextWindow: number;
  parameterSizeLabel?: string;
  vramEstimateGb?: number;
  available: boolean;
  availabilityStatus: ModelAvailabilityStatus;
  availabilityReason: string;
  privacy: "local-only" | "cloud-provider";
  costLabel: string;
};

export type PromptPolicyPreferences = {
  localOnly: boolean;
  allowPaidModels: boolean;
  preferredModelId?: string;
};

export type ModelRecommendation = {
  recommendedModelName: string;
  recommendedModelId: string | null;
  provider: ModelProviderId | "deterministic";
  locality: ModelLocality;
  tier: ModelPricingTier;
  available: boolean;
  availabilityStatus: ModelAvailabilityStatus;
  reason: string;
  fallbackModelName?: string;
  fallbackModelId?: string;
};
