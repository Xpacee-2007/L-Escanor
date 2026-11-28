import type { ModelPricingSpec } from "./l-escanor-pricing";

export type ModelProviderId = "ollama" | "google" | "openrouter" | "openai";

export type ModelLocality = "local" | "cloud";

export type ModelPricingTier = "free-local" | "free-cloud" | "paid" | "unknown";

export type ModelCapability =
  "text" | "structured-output" | "vision" | "reasoning" | "coding" | "tool-calling" | "streaming";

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
  supportsVision: boolean;
  supportsToolCalling: boolean;
  supportsStreaming: boolean;
  contextWindow: number | null;
  parameterSizeLabel?: string;
  quantization?: string;
  sizeBytes?: number;
  vramEstimateGb?: number;
  running?: boolean;
  runningVramBytes?: number;
  available: boolean;
  availabilityStatus: ModelAvailabilityStatus;
  availabilityReason: string;
  privacy: "local-only" | "cloud-provider";
  costLabel: string;
  rateLimitInfo?: string;
  pricing?: ModelPricingSpec;
};

export type ProviderConnectionStatus = {
  provider: ModelProviderId;
  label: string;
  locality: ModelLocality;
  configured: boolean;
  reachable: boolean;
  statusLabel: string;
  detail: string;
  version?: string;
  runningModelsCount?: number;
};

export type HardwareSnapshot = {
  cpuCores: number;
  systemRamTotalGb: number;
  systemRamFreeGb: number;
  gpuName: string | null;
  gpuVramTotalGb: number | null;
  gpuVramFreeGb: number | null;
  gpuVramUsedGb: number | null;
  gpuTelemetryAvailable: boolean;
  telemetrySource: string;
  configuredVramBudgetGb: number;
  configuredRamBudgetGb: number;
};

export type RoutingPolicyConfig = {
  allowPaidModels: boolean;
  preferLocalModels: boolean;
  allowFreeCloudModels: boolean;
  localOnly: boolean;
  preferredModelId?: string;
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
