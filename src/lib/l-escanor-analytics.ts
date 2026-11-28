import {
  clearPerformanceRecords,
  readPerformanceRecords,
  type PerformanceRecord,
} from "./l-escanor-performance";
import type {
  PromptOptimizationComparison,
  PromptOptimizationMode,
} from "./l-escanor-prompt-optimizer";

const OPTIMIZATION_STORAGE_KEY = "l-escanor-optimization-v1";
const MAX_COMPARISONS = 200;

export type OptimizationHistoryEntry = {
  id: string;
  timestamp: number;
  mode: PromptOptimizationMode;
  originalPromptPreview: string;
  optimizedPromptPreview: string;
  originalLength: number;
  optimizedLength: number;
  originalTokens: number;
  optimizedTokens: number;
  tokenDelta: number;
  reductionPercent: number | null;
  measurementMethod: "heuristic-char-4";
  isActualMeasurement: false;
};

export type AnalyticsDateFilter = {
  preset: "all" | "today" | "7d" | "30d" | "custom";
  startDate?: string;
  endDate?: string;
};

export type AnalyticsBreakdownRow = {
  key: string;
  label: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  knownCostUsd: number;
  unknownCostCount: number;
};

export type AnalyticsTimePoint = {
  date: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  knownCostUsd: number;
};

export type AnalyticsSummary = {
  totalRequests: number;
  deterministicRequests: number;
  aiRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCachedInputTokens: number;
  totalReasoningTokens: number;
  totalTokens: number;
  actualMeasurementCount: number;
  estimatedMeasurementCount: number;
  actualMeasuredTokens: number;
  estimatedOnlyTokens: number;
  totalKnownCostUsd: number;
  unknownCostRequests: number;
  localRequests: number;
  cloudRequests: number;
  freeRequests: number;
  paidRequests: number;
  averageLatencyMs: number;
  fallbackCount: number;
  fallbackRatePercent: number;
  providerBreakdown: AnalyticsBreakdownRow[];
  modelBreakdown: AnalyticsBreakdownRow[];
  taskBreakdown: AnalyticsBreakdownRow[];
  dailySeries: AnalyticsTimePoint[];
  promptOptimizationStats: {
    comparisonsCount: number;
    estimatedTokensSaved: number;
    averageReductionPercent: number | null;
  };
  contextOptimizationStats: {
    optimizedRequests: number;
    summarizedMessagesTotal: number;
    deduplicatedMessagesTotal: number;
    estimatedTokensSaved: number;
  };
};

/**
 * Truncate preview text for local optimization history to avoid persisting sensitive full prompts.
 */
function safePromptPreview(text: string): string {
  const collapsed = text.trim().replace(/\s+/g, " ");
  return collapsed.length > 160 ? `${collapsed.slice(0, 157)}...` : collapsed;
}

export function readOptimizationComparisons(): OptimizationHistoryEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(OPTIMIZATION_STORAGE_KEY) ?? "[]",
    ) as unknown;
    if (!Array.isArray(parsed)) return [];
    const results: OptimizationHistoryEntry[] = [];
    for (const item of parsed) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
      const row = item as Partial<OptimizationHistoryEntry>;
      if (typeof row.originalTokens !== "number" || typeof row.optimizedTokens !== "number") {
        continue;
      }
      results.push({
        id: typeof row.id === "string" && row.id ? row.id : crypto.randomUUID(),
        timestamp:
          typeof row.timestamp === "number" && Number.isFinite(row.timestamp)
            ? row.timestamp
            : Date.now(),
        mode: row.mode === "conservative" || row.mode === "efficient" ? row.mode : "balanced",
        originalPromptPreview:
          typeof row.originalPromptPreview === "string" ? row.originalPromptPreview : "",
        optimizedPromptPreview:
          typeof row.optimizedPromptPreview === "string" ? row.optimizedPromptPreview : "",
        originalLength: typeof row.originalLength === "number" ? row.originalLength : 0,
        optimizedLength: typeof row.optimizedLength === "number" ? row.optimizedLength : 0,
        originalTokens: row.originalTokens,
        optimizedTokens: row.optimizedTokens,
        tokenDelta:
          typeof row.tokenDelta === "number"
            ? row.tokenDelta
            : row.originalTokens - row.optimizedTokens,
        reductionPercent: typeof row.reductionPercent === "number" ? row.reductionPercent : null,
        measurementMethod: "heuristic-char-4",
        isActualMeasurement: false,
      });
    }
    return results;
  } catch {
    return [];
  }
}

export function recordOptimizationComparison(
  comparison: PromptOptimizationComparison,
): OptimizationHistoryEntry | null {
  if (typeof window === "undefined") return null;

  const entry: OptimizationHistoryEntry = {
    id: comparison.id,
    timestamp: comparison.timestamp,
    mode: comparison.mode,
    originalPromptPreview: safePromptPreview(comparison.originalPrompt),
    optimizedPromptPreview: safePromptPreview(comparison.optimizedPrompt),
    originalLength: comparison.originalLength,
    optimizedLength: comparison.optimizedLength,
    originalTokens: comparison.originalTokens,
    optimizedTokens: comparison.optimizedTokens,
    tokenDelta: comparison.tokenDelta,
    reductionPercent: comparison.reductionPercent,
    measurementMethod: "heuristic-char-4",
    isActualMeasurement: false,
  };

  try {
    const existing = readOptimizationComparisons();
    const next = [...existing, entry].slice(-MAX_COMPARISONS);
    window.localStorage.setItem(OPTIMIZATION_STORAGE_KEY, JSON.stringify(next));
    return entry;
  } catch {
    return null;
  }
}

export function clearOptimizationComparisons(): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.removeItem(OPTIMIZATION_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function clearAllAnalytics(): boolean {
  const perf = clearPerformanceRecords();
  const opt = clearOptimizationComparisons();
  return perf || opt;
}

export function filterByDateRange<T extends { timestamp: number }>(
  items: T[],
  filter: AnalyticsDateFilter,
  now = Date.now(),
): T[] {
  if (filter.preset === "all") return items;

  if (filter.preset === "today") {
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    return items.filter((item) => item.timestamp >= startOfDay.getTime());
  }

  if (filter.preset === "7d") {
    const cutoff = now - 7 * 24 * 60 * 60 * 1000;
    return items.filter((item) => item.timestamp >= cutoff);
  }

  if (filter.preset === "30d") {
    const cutoff = now - 30 * 24 * 60 * 60 * 1000;
    return items.filter((item) => item.timestamp >= cutoff);
  }

  // custom date strings (YYYY-MM-DD)
  const startMs = filter.startDate ? new Date(`${filter.startDate}T00:00:00`).getTime() : null;
  const endMs = filter.endDate ? new Date(`${filter.endDate}T23:59:59.999`).getTime() : null;

  return items.filter((item) => {
    if (startMs !== null && Number.isFinite(startMs) && item.timestamp < startMs) return false;
    if (endMs !== null && Number.isFinite(endMs) && item.timestamp > endMs) return false;
    return true;
  });
}

function effectiveTokensForRecord(record: PerformanceRecord): {
  input: number;
  output: number;
  total: number;
  isActual: boolean;
} {
  const hasActual =
    record.tokenUsageSource === "measured" &&
    typeof record.measuredInputTokens === "number" &&
    typeof record.measuredOutputTokens === "number";

  if (hasActual) {
    const input = record.measuredInputTokens!;
    const output = record.measuredOutputTokens!;
    const total = record.measuredTotalTokens ?? input + output;
    return { input, output, total, isActual: true };
  }

  const input =
    typeof record.measuredInputTokens === "number"
      ? record.measuredInputTokens
      : record.estimatedInputTokens;
  const output = typeof record.measuredOutputTokens === "number" ? record.measuredOutputTokens : 0;
  const total =
    typeof record.measuredTotalTokens === "number" ? record.measuredTotalTokens : input + output;
  return { input, output, total, isActual: false };
}

function accumulateBreakdown(
  map: Map<string, AnalyticsBreakdownRow>,
  key: string,
  label: string,
  tokens: { input: number; output: number; total: number },
  knownCostUsd: number,
  isUnknownCost: boolean,
) {
  const existing = map.get(key) ?? {
    key,
    label,
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    knownCostUsd: 0,
    unknownCostCount: 0,
  };
  existing.requests += 1;
  existing.inputTokens += tokens.input;
  existing.outputTokens += tokens.output;
  existing.totalTokens += tokens.total;
  existing.knownCostUsd = Number((existing.knownCostUsd + knownCostUsd).toFixed(8));
  if (isUnknownCost) existing.unknownCostCount += 1;
  map.set(key, existing);
}

export function aggregateAnalytics(
  records: PerformanceRecord[],
  comparisons: OptimizationHistoryEntry[],
): AnalyticsSummary {
  let deterministicRequests = 0;
  let aiRequests = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCachedInputTokens = 0;
  let totalReasoningTokens = 0;
  let totalTokens = 0;
  let actualMeasurementCount = 0;
  let estimatedMeasurementCount = 0;
  let actualMeasuredTokens = 0;
  let estimatedOnlyTokens = 0;
  let totalKnownCostUsd = 0;
  let unknownCostRequests = 0;
  let localRequests = 0;
  let cloudRequests = 0;
  let freeRequests = 0;
  let paidRequests = 0;
  let latencySum = 0;
  let fallbackCount = 0;

  let contextOptimizedRequests = 0;
  let summarizedMessagesTotal = 0;
  let deduplicatedMessagesTotal = 0;
  let contextTokensSaved = 0;

  const providerMap = new Map<string, AnalyticsBreakdownRow>();
  const modelMap = new Map<string, AnalyticsBreakdownRow>();
  const taskMap = new Map<string, AnalyticsBreakdownRow>();
  const dailyMap = new Map<string, AnalyticsTimePoint>();

  for (const record of records) {
    if (record.level === "L0" || record.route === "Deterministic") {
      deterministicRequests += 1;
    } else {
      aiRequests += 1;
    }

    const tok = effectiveTokensForRecord(record);
    totalInputTokens += tok.input;
    totalOutputTokens += tok.output;
    totalTokens += tok.total;
    totalCachedInputTokens += record.cachedInputTokens ?? 0;
    totalReasoningTokens += record.reasoningTokens ?? 0;

    if (tok.isActual) {
      actualMeasurementCount += 1;
      actualMeasuredTokens += tok.total;
    } else {
      estimatedMeasurementCount += 1;
      estimatedOnlyTokens += tok.total;
    }

    const isUnknownCost =
      record.costStatus === "unknown" ||
      (record.pricingClassification === "paid" &&
        (record.estimatedCostUsd === null || record.estimatedCostUsd === undefined));
    const knownCost =
      !isUnknownCost &&
      typeof record.estimatedCostUsd === "number" &&
      Number.isFinite(record.estimatedCostUsd)
        ? record.estimatedCostUsd
        : 0;

    if (isUnknownCost) {
      unknownCostRequests += 1;
    } else {
      totalKnownCostUsd = Number((totalKnownCostUsd + knownCost).toFixed(8));
    }

    const locality =
      record.locality ??
      (record.level === "L0" || record.provider === "ollama" ? "local" : "cloud");
    if (locality === "local") localRequests += 1;
    else cloudRequests += 1;

    if (record.pricingClassification === "paid" || record.pricingTier === "paid") {
      paidRequests += 1;
    } else if (
      record.pricingClassification === "free-local" ||
      record.pricingClassification === "free-cloud"
    ) {
      freeRequests += 1;
    }

    latencySum += record.latencyMs;
    if (record.fallbackAttempts && record.fallbackAttempts.length > 0) {
      fallbackCount += 1;
    }

    if (record.contextOptimization && record.contextOptimization.status === "optimized") {
      contextOptimizedRequests += 1;
      summarizedMessagesTotal += record.contextOptimization.summarizedMessagesCount;
      deduplicatedMessagesTotal += record.contextOptimization.deduplicatedMessagesCount;
      contextTokensSaved += record.contextOptimization.tokensSavedEstimate;
    }

    const providerKey = String(record.provider || "unknown");
    accumulateBreakdown(providerMap, providerKey, providerKey, tok, knownCost, isUnknownCost);

    const modelKey = record.modelId || record.route || "unknown";
    accumulateBreakdown(modelMap, modelKey, modelKey, tok, knownCost, isUnknownCost);

    const taskKey = String(record.task || "unknown");
    accumulateBreakdown(taskMap, taskKey, taskKey, tok, knownCost, isUnknownCost);

    const dayKey = new Date(record.timestamp).toISOString().slice(0, 10);
    const dayPoint = dailyMap.get(dayKey) ?? {
      date: dayKey,
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      knownCostUsd: 0,
    };
    dayPoint.requests += 1;
    dayPoint.inputTokens += tok.input;
    dayPoint.outputTokens += tok.output;
    dayPoint.totalTokens += tok.total;
    dayPoint.knownCostUsd = Number((dayPoint.knownCostUsd + knownCost).toFixed(8));
    dailyMap.set(dayKey, dayPoint);
  }

  const totalRequests = records.length;
  const averageLatencyMs = totalRequests > 0 ? Math.round(latencySum / totalRequests) : 0;
  const fallbackRatePercent =
    totalRequests > 0 ? Number(((fallbackCount / totalRequests) * 100).toFixed(1)) : 0;

  const estimatedPromptSaved = comparisons.reduce(
    (sum, item) => sum + Math.max(0, item.tokenDelta),
    0,
  );
  const measurablePct = comparisons
    .map((c) => c.reductionPercent)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const avgReductionPercent =
    measurablePct.length > 0
      ? Number((measurablePct.reduce((sum, val) => sum + val, 0) / measurablePct.length).toFixed(1))
      : null;

  return {
    totalRequests,
    deterministicRequests,
    aiRequests,
    totalInputTokens,
    totalOutputTokens,
    totalCachedInputTokens,
    totalReasoningTokens,
    totalTokens,
    actualMeasurementCount,
    estimatedMeasurementCount,
    actualMeasuredTokens,
    estimatedOnlyTokens,
    totalKnownCostUsd,
    unknownCostRequests,
    localRequests,
    cloudRequests,
    freeRequests,
    paidRequests,
    averageLatencyMs,
    fallbackCount,
    fallbackRatePercent,
    providerBreakdown: [...providerMap.values()].sort((a, b) => b.requests - a.requests),
    modelBreakdown: [...modelMap.values()].sort((a, b) => b.requests - a.requests),
    taskBreakdown: [...taskMap.values()].sort((a, b) => b.requests - a.requests),
    dailySeries: [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    promptOptimizationStats: {
      comparisonsCount: comparisons.length,
      estimatedTokensSaved: estimatedPromptSaved,
      averageReductionPercent: avgReductionPercent,
    },
    contextOptimizationStats: {
      optimizedRequests: contextOptimizedRequests,
      summarizedMessagesTotal,
      deduplicatedMessagesTotal,
      estimatedTokensSaved: contextTokensSaved,
    },
  };
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  // Prevent CSV spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportAnalyticsToJson(
  records: PerformanceRecord[],
  comparisons: OptimizationHistoryEntry[],
): string {
  const sanitizedRecords = records.map((record) => ({
    id: record.id,
    requestId: record.requestId ?? null,
    timestamp: new Date(record.timestamp).toISOString(),
    provider: record.provider,
    modelId: record.modelId ?? record.route,
    routingLevel: record.level,
    locality: record.locality ?? "unknown",
    pricingClassification: record.pricingClassification ?? "unknown",
    costStatus: record.costStatus ?? "unknown",
    estimatedCostUsd: record.estimatedCostUsd ?? null,
    inputTokens: record.measuredInputTokens ?? record.estimatedInputTokens ?? 0,
    outputTokens: record.measuredOutputTokens ?? 0,
    totalTokens:
      record.measuredTotalTokens ??
      (record.measuredInputTokens ?? record.estimatedInputTokens ?? 0) +
        (record.measuredOutputTokens ?? 0),
    cachedInputTokens: record.cachedInputTokens ?? null,
    reasoningTokens: record.reasoningTokens ?? null,
    measurementType: record.tokenUsageSource ?? "estimated",
    measurementMethod: record.tokenMeasurementMethod ?? "heuristic-char-4",
    task: record.task,
    complexity: record.complexity,
    latencyMs: record.latencyMs,
    fallbackUsed: Boolean(record.fallbackAttempts && record.fallbackAttempts.length > 0),
    routeReason: record.routeReason,
    contextOptimization: record.contextOptimization ?? null,
  }));

  const payload = {
    schemaVersion: "escanor-analytics-export-v1",
    exportedAt: new Date().toISOString(),
    containsCredentials: false,
    summary: aggregateAnalytics(records, comparisons),
    requests: sanitizedRecords,
    promptOptimizations: comparisons,
  };

  return JSON.stringify(payload, null, 2);
}

export function exportAnalyticsToCsv(records: PerformanceRecord[]): string {
  const headers = [
    "timestamp_iso",
    "request_id",
    "provider",
    "model_id",
    "routing_level",
    "locality",
    "pricing_classification",
    "cost_status",
    "cost_usd",
    "input_tokens",
    "output_tokens",
    "total_tokens",
    "cached_input_tokens",
    "reasoning_tokens",
    "measurement_type",
    "measurement_method",
    "task",
    "latency_ms",
    "fallback_used",
    "route_reason",
  ];

  const rows = records.map((record) => {
    const inputTokens = record.measuredInputTokens ?? record.estimatedInputTokens ?? 0;
    const outputTokens = record.measuredOutputTokens ?? 0;
    const totalTokens = record.measuredTotalTokens ?? inputTokens + outputTokens;

    return [
      new Date(record.timestamp).toISOString(),
      record.requestId ?? "",
      record.provider,
      record.modelId ?? record.route,
      record.level,
      record.locality ?? "unknown",
      record.pricingClassification ?? "unknown",
      record.costStatus ?? "unknown",
      record.estimatedCostUsd ?? "",
      inputTokens,
      outputTokens,
      totalTokens,
      record.cachedInputTokens ?? "",
      record.reasoningTokens ?? "",
      record.tokenUsageSource ?? "estimated",
      record.tokenMeasurementMethod ?? "heuristic-char-4",
      record.task,
      record.latencyMs,
      Boolean(record.fallbackAttempts && record.fallbackAttempts.length > 0),
      record.routeReason,
    ]
      .map(escapeCsvCell)
      .join(",");
  });

  return [headers.join(","), ...rows].join("\n");
}

export function loadStoredAnalytics(): {
  records: PerformanceRecord[];
  comparisons: OptimizationHistoryEntry[];
} {
  return {
    records: readPerformanceRecords(),
    comparisons: readOptimizationComparisons(),
  };
}
