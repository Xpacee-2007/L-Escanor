import {
  calculateModelRequestCost,
  resolveModelPricing,
  type CostCalculationStatus,
  type PricingClassification,
} from "./l-escanor-pricing";
import type { TokenMeasurementMethod } from "./l-escanor-token-accounting";
import type { FallbackAttemptRecord, RouteMetadata } from "./l-escanor-types";

const STORAGE_KEY = "l-escanor-performance-v1";
const MAX_RECORDS = 500;

export type PerformanceRecord = {
  id: string;
  requestId?: string;
  timestamp: number;
  level: RouteMetadata["level"];
  route: RouteMetadata["path"];
  provider: RouteMetadata["provider"] | "unknown";
  modelId?: string;
  locality?: RouteMetadata["locality"];
  pricingTier?: RouteMetadata["pricingTier"];
  pricingClassification?: PricingClassification;
  costStatus?: CostCalculationStatus;
  pricingVersion?: string;
  pricingSource?: string;
  operatingCostNote?: string;
  task: RouteMetadata["task"] | "unknown";
  complexity: RouteMetadata["complexity"] | "unknown";
  routingConfidence: number;
  routeReason: string;
  latencyMs: number;
  estimatedInputTokens: number;
  estimatedTokensAvoided: number;
  measuredInputTokens?: number;
  measuredOutputTokens?: number;
  measuredTotalTokens?: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
  promptInputTokens?: number;
  historyInputTokens?: number;
  toolTokens?: number;
  tokenUsageSource?: "measured" | "estimated";
  tokenMeasurementMethod?: TokenMeasurementMethod;
  fallbackAttempts?: FallbackAttemptRecord[];
  estimatedCostUsd?: number | null;
  contextOptimization?: RouteMetadata["contextOptimization"];
};

function isFinitePositiveOrZero(val: unknown): val is number {
  return typeof val === "number" && Number.isFinite(val) && val >= 0;
}

function sanitizeLegacyCostAndClassification(record: Partial<PerformanceRecord>): {
  pricingClassification: PricingClassification;
  costStatus: CostCalculationStatus;
  estimatedCostUsd: number | null;
} {
  const provider = record.provider ?? "unknown";
  const modelId = typeof record.modelId === "string" ? record.modelId : "";

  if (record.pricingClassification && record.costStatus) {
    return {
      pricingClassification: record.pricingClassification,
      costStatus: record.costStatus,
      estimatedCostUsd:
        record.estimatedCostUsd === null || isFinitePositiveOrZero(record.estimatedCostUsd)
          ? record.estimatedCostUsd
          : null,
    };
  }

  const pricing = resolveModelPricing({
    provider:
      provider === "ollama" ||
      provider === "google" ||
      provider === "openrouter" ||
      provider === "openai" ||
      provider === "deterministic"
        ? provider
        : "unknown",
    modelId: modelId || (record.level === "L0" ? "deterministic:l0" : "unknown"),
    tier: record.pricingTier,
  });

  const cost = calculateModelRequestCost({
    pricing,
    inputTokens: isFinitePositiveOrZero(record.measuredInputTokens)
      ? record.measuredInputTokens
      : isFinitePositiveOrZero(record.estimatedInputTokens)
        ? record.estimatedInputTokens
        : null,
    outputTokens: isFinitePositiveOrZero(record.measuredOutputTokens)
      ? record.measuredOutputTokens
      : null,
    cachedInputTokens: isFinitePositiveOrZero(record.cachedInputTokens)
      ? record.cachedInputTokens
      : null,
    usageIsActual: record.tokenUsageSource === "measured",
  });

  return {
    pricingClassification: pricing.classification,
    costStatus: cost.status,
    estimatedCostUsd:
      record.estimatedCostUsd !== undefined ? record.estimatedCostUsd : cost.totalCostUsd,
  };
}

export function readPerformanceRecords(): PerformanceRecord[] {
  if (typeof window === "undefined") return [];

  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];

    const records: PerformanceRecord[] = [];
    for (const rawItem of parsed) {
      if (typeof rawItem !== "object" || rawItem === null || Array.isArray(rawItem)) {
        continue;
      }
      const record = rawItem as Partial<PerformanceRecord>;
      const timestamp =
        typeof record.timestamp === "number" && Number.isFinite(record.timestamp)
          ? record.timestamp
          : Date.now();
      const level =
        record.level === "L0" ||
        record.level === "L1" ||
        record.level === "L2" ||
        record.level === "L5"
          ? record.level
          : record.route === "Deterministic"
            ? "L0"
            : "L1";

      const legacy = sanitizeLegacyCostAndClassification(record);

      records.push({
        id: typeof record.id === "string" && record.id ? record.id : crypto.randomUUID(),
        ...(typeof record.requestId === "string" && record.requestId
          ? { requestId: record.requestId }
          : {}),
        timestamp,
        level,
        route: typeof record.route === "string" && record.route ? record.route : "Unknown",
        provider: record.provider ?? "unknown",
        task: record.task ?? "unknown",
        complexity: record.complexity ?? "unknown",
        routingConfidence:
          typeof record.routingConfidence === "number" && Number.isFinite(record.routingConfidence)
            ? record.routingConfidence
            : 0,
        routeReason:
          typeof record.routeReason === "string" && record.routeReason
            ? record.routeReason
            : "Reason not recorded",
        latencyMs: isFinitePositiveOrZero(record.latencyMs) ? record.latencyMs : 0,
        estimatedInputTokens: isFinitePositiveOrZero(record.estimatedInputTokens)
          ? record.estimatedInputTokens
          : 0,
        estimatedTokensAvoided: isFinitePositiveOrZero(record.estimatedTokensAvoided)
          ? record.estimatedTokensAvoided
          : 0,
        ...(typeof record.modelId === "string" ? { modelId: record.modelId } : {}),
        ...(record.locality === "local" || record.locality === "cloud"
          ? { locality: record.locality }
          : {}),
        ...(record.pricingTier ? { pricingTier: record.pricingTier } : {}),
        pricingClassification: legacy.pricingClassification,
        costStatus: legacy.costStatus,
        ...(typeof record.pricingVersion === "string"
          ? { pricingVersion: record.pricingVersion }
          : {}),
        ...(typeof record.pricingSource === "string"
          ? { pricingSource: record.pricingSource }
          : {}),
        ...(typeof record.operatingCostNote === "string"
          ? { operatingCostNote: record.operatingCostNote }
          : {}),
        ...(isFinitePositiveOrZero(record.measuredInputTokens)
          ? { measuredInputTokens: record.measuredInputTokens }
          : {}),
        ...(isFinitePositiveOrZero(record.measuredOutputTokens)
          ? { measuredOutputTokens: record.measuredOutputTokens }
          : {}),
        ...(isFinitePositiveOrZero(record.measuredTotalTokens)
          ? { measuredTotalTokens: record.measuredTotalTokens }
          : {}),
        ...(isFinitePositiveOrZero(record.cachedInputTokens)
          ? { cachedInputTokens: record.cachedInputTokens }
          : {}),
        ...(isFinitePositiveOrZero(record.reasoningTokens)
          ? { reasoningTokens: record.reasoningTokens }
          : {}),
        ...(isFinitePositiveOrZero(record.promptInputTokens)
          ? { promptInputTokens: record.promptInputTokens }
          : {}),
        ...(isFinitePositiveOrZero(record.historyInputTokens)
          ? { historyInputTokens: record.historyInputTokens }
          : {}),
        ...(isFinitePositiveOrZero(record.toolTokens) ? { toolTokens: record.toolTokens } : {}),
        ...(record.tokenUsageSource === "measured" || record.tokenUsageSource === "estimated"
          ? { tokenUsageSource: record.tokenUsageSource }
          : {}),
        ...(record.tokenMeasurementMethod
          ? { tokenMeasurementMethod: record.tokenMeasurementMethod }
          : {}),
        ...(Array.isArray(record.fallbackAttempts)
          ? { fallbackAttempts: record.fallbackAttempts }
          : {}),
        estimatedCostUsd: legacy.estimatedCostUsd,
        ...(record.contextOptimization ? { contextOptimization: record.contextOptimization } : {}),
      });
    }

    return records;
  } catch {
    return [];
  }
}

export function recordPerformance(metadata: RouteMetadata): PerformanceRecord | null {
  if (typeof window === "undefined") return null;

  const costResolution = sanitizeLegacyCostAndClassification({
    level: metadata.level,
    provider: metadata.provider ?? "unknown",
    ...(metadata.modelId !== undefined ? { modelId: metadata.modelId } : {}),
    ...(metadata.pricingTier !== undefined ? { pricingTier: metadata.pricingTier } : {}),
    ...(metadata.pricingClassification !== undefined
      ? { pricingClassification: metadata.pricingClassification }
      : {}),
    ...(metadata.costStatus !== undefined ? { costStatus: metadata.costStatus } : {}),
    ...(metadata.estimatedCostUsd !== undefined
      ? { estimatedCostUsd: metadata.estimatedCostUsd }
      : {}),
    ...(metadata.measuredInputTokens !== undefined
      ? { measuredInputTokens: metadata.measuredInputTokens }
      : {}),
    ...(metadata.measuredOutputTokens !== undefined
      ? { measuredOutputTokens: metadata.measuredOutputTokens }
      : {}),
    ...(metadata.estimatedInputTokens !== undefined
      ? { estimatedInputTokens: metadata.estimatedInputTokens }
      : {}),
    ...(metadata.cachedInputTokens !== undefined
      ? { cachedInputTokens: metadata.cachedInputTokens }
      : {}),
    ...(metadata.tokenUsageSource !== undefined
      ? { tokenUsageSource: metadata.tokenUsageSource }
      : {}),
  });

  const record: PerformanceRecord = {
    id: crypto.randomUUID(),
    ...(metadata.requestId !== undefined ? { requestId: metadata.requestId } : {}),
    timestamp: Date.now(),
    level: metadata.level,
    route: metadata.path,
    provider: metadata.provider ?? "unknown",
    task: metadata.task ?? "unknown",
    complexity: metadata.complexity ?? "unknown",
    routingConfidence: metadata.routingConfidence ?? 0,
    routeReason: metadata.routeReason ?? "Reason not recorded",
    latencyMs: metadata.latencyMs,
    estimatedInputTokens: metadata.estimatedInputTokens ?? 0,
    estimatedTokensAvoided: metadata.tokensAvoided,
    pricingClassification: costResolution.pricingClassification,
    costStatus: costResolution.costStatus,
    estimatedCostUsd: costResolution.estimatedCostUsd,
    ...(metadata.modelId !== undefined ? { modelId: metadata.modelId } : {}),
    ...(metadata.locality !== undefined ? { locality: metadata.locality } : {}),
    ...(metadata.pricingTier !== undefined ? { pricingTier: metadata.pricingTier } : {}),
    ...(metadata.pricingVersion !== undefined ? { pricingVersion: metadata.pricingVersion } : {}),
    ...(metadata.pricingSource !== undefined ? { pricingSource: metadata.pricingSource } : {}),
    ...(metadata.operatingCostNote !== undefined
      ? { operatingCostNote: metadata.operatingCostNote }
      : {}),
    ...(metadata.measuredInputTokens !== undefined
      ? { measuredInputTokens: metadata.measuredInputTokens }
      : {}),
    ...(metadata.measuredOutputTokens !== undefined
      ? { measuredOutputTokens: metadata.measuredOutputTokens }
      : {}),
    ...(metadata.measuredTotalTokens !== undefined
      ? { measuredTotalTokens: metadata.measuredTotalTokens }
      : {}),
    ...(metadata.cachedInputTokens !== undefined
      ? { cachedInputTokens: metadata.cachedInputTokens }
      : {}),
    ...(metadata.reasoningTokens !== undefined
      ? { reasoningTokens: metadata.reasoningTokens }
      : {}),
    ...(metadata.promptInputTokens !== undefined
      ? { promptInputTokens: metadata.promptInputTokens }
      : {}),
    ...(metadata.historyInputTokens !== undefined
      ? { historyInputTokens: metadata.historyInputTokens }
      : {}),
    ...(metadata.toolTokens !== undefined ? { toolTokens: metadata.toolTokens } : {}),
    ...(metadata.tokenUsageSource !== undefined
      ? { tokenUsageSource: metadata.tokenUsageSource }
      : {}),
    ...(metadata.tokenMeasurementMethod !== undefined
      ? { tokenMeasurementMethod: metadata.tokenMeasurementMethod }
      : {}),
    ...(metadata.fallbackAttempts !== undefined
      ? { fallbackAttempts: metadata.fallbackAttempts }
      : {}),
    ...(metadata.contextOptimization !== undefined
      ? { contextOptimization: metadata.contextOptimization }
      : {}),
  };

  try {
    const records = [...readPerformanceRecords(), record].slice(-MAX_RECORDS);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
    return record;
  } catch {
    return null;
  }
}

export function clearPerformanceRecords(): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function getHistoricalModelStats(): Array<{
  modelId: string;
  avgLatencyMs: number;
  sampleCount: number;
}> {
  const records = readPerformanceRecords();
  const grouped = new Map<string, { totalLatency: number; count: number }>();

  for (const record of records) {
    if (!record.modelId || record.latencyMs <= 0) continue;
    const entry = grouped.get(record.modelId) ?? { totalLatency: 0, count: 0 };
    entry.totalLatency += record.latencyMs;
    entry.count += 1;
    grouped.set(record.modelId, entry);
  }

  return Array.from(grouped.entries()).map(([modelId, entry]) => ({
    modelId,
    avgLatencyMs: Math.round(entry.totalLatency / entry.count),
    sampleCount: entry.count,
  }));
}
