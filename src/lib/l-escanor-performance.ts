import type { FallbackAttemptRecord, RouteMetadata } from "./l-escanor-types";

const STORAGE_KEY = "l-escanor-performance-v1";
const MAX_RECORDS = 500;

export type PerformanceRecord = {
  id: string;
  timestamp: number;
  level: RouteMetadata["level"];
  route: RouteMetadata["path"];
  provider: RouteMetadata["provider"] | "unknown";
  modelId?: string;
  locality?: RouteMetadata["locality"];
  pricingTier?: RouteMetadata["pricingTier"];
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
  tokenUsageSource?: "measured" | "estimated";
  fallbackAttempts?: FallbackAttemptRecord[];
  estimatedCostUsd?: number | null;
};

export function readPerformanceRecords(): PerformanceRecord[] {
  if (typeof window === "undefined") return [];

  try {
    const saved = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "[]",
    ) as Partial<PerformanceRecord>[];

    if (!Array.isArray(saved)) return [];

    return saved.map((record) => ({
      ...record,
      id: record.id ?? crypto.randomUUID(),
      timestamp: record.timestamp ?? Date.now(),
      level: record.level ?? (record.route === "Deterministic" ? "L0" : "L1"),
      route: record.route ?? "Unknown",
      provider: record.provider ?? "unknown",
      task: record.task ?? "unknown",
      complexity: record.complexity ?? "unknown",
      routingConfidence: record.routingConfidence ?? 0,
      routeReason: record.routeReason ?? "Reason not recorded",
      latencyMs: record.latencyMs ?? 0,
      estimatedInputTokens: record.estimatedInputTokens ?? 0,
      estimatedTokensAvoided: record.estimatedTokensAvoided ?? 0,
      ...(typeof record.modelId === "string" ? { modelId: record.modelId } : {}),
      ...(record.locality === "local" || record.locality === "cloud"
        ? { locality: record.locality }
        : {}),
      ...(record.pricingTier ? { pricingTier: record.pricingTier } : {}),
      ...(typeof record.measuredInputTokens === "number"
        ? { measuredInputTokens: record.measuredInputTokens }
        : {}),
      ...(typeof record.measuredOutputTokens === "number"
        ? { measuredOutputTokens: record.measuredOutputTokens }
        : {}),
      ...(typeof record.measuredTotalTokens === "number"
        ? { measuredTotalTokens: record.measuredTotalTokens }
        : {}),
      ...(record.tokenUsageSource === "measured" || record.tokenUsageSource === "estimated"
        ? { tokenUsageSource: record.tokenUsageSource }
        : {}),
      ...(Array.isArray(record.fallbackAttempts)
        ? { fallbackAttempts: record.fallbackAttempts }
        : {}),
      ...(record.estimatedCostUsd !== undefined
        ? { estimatedCostUsd: record.estimatedCostUsd }
        : {}),
    })) as PerformanceRecord[];
  } catch {
    return [];
  }
}

export function recordPerformance(metadata: RouteMetadata): PerformanceRecord | null {
  if (typeof window === "undefined") return null;

  const record: PerformanceRecord = {
    id: crypto.randomUUID(),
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
    ...(metadata.modelId !== undefined ? { modelId: metadata.modelId } : {}),
    ...(metadata.locality !== undefined ? { locality: metadata.locality } : {}),
    ...(metadata.pricingTier !== undefined ? { pricingTier: metadata.pricingTier } : {}),
    ...(metadata.measuredInputTokens !== undefined
      ? { measuredInputTokens: metadata.measuredInputTokens }
      : {}),
    ...(metadata.measuredOutputTokens !== undefined
      ? { measuredOutputTokens: metadata.measuredOutputTokens }
      : {}),
    ...(metadata.measuredTotalTokens !== undefined
      ? { measuredTotalTokens: metadata.measuredTotalTokens }
      : {}),
    ...(metadata.tokenUsageSource !== undefined
      ? { tokenUsageSource: metadata.tokenUsageSource }
      : {}),
    ...(metadata.fallbackAttempts !== undefined
      ? { fallbackAttempts: metadata.fallbackAttempts }
      : {}),
    ...(metadata.estimatedCostUsd !== undefined
      ? { estimatedCostUsd: metadata.estimatedCostUsd }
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
