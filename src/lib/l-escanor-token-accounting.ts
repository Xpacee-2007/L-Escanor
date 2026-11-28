export type TokenMeasurementMethod = "provider-actual" | "provider-count-api" | "heuristic-char-4";

export type ProviderReportedUsage = {
  inputTokens?: number | undefined;
  outputTokens?: number | undefined;
  totalTokens?: number | undefined;
  inputTokenDetails?: {
    noCacheTokens?: number | undefined;
    cacheReadTokens?: number | undefined;
    cacheWriteTokens?: number | undefined;
  };
  outputTokenDetails?: {
    textTokens?: number | undefined;
    reasoningTokens?: number | undefined;
  };
};

export type TokenUsageAccounting = {
  requestId: string;
  timestamp: number;
  provider: string;
  modelId: string;
  taskCategory: string;
  routingLevel: "L0" | "L1" | "L2" | "L5";
  fallbackUsed: boolean;

  inputTokens: number;
  outputTokens: number;
  totalTokens: number;

  cachedInputTokens: number | null;
  reasoningTokens: number | null;
  promptTokens: number;
  historyTokens: number;
  toolTokens: number | null;

  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  estimatedTotalTokens: number;

  actualInputTokens: number | null;
  actualOutputTokens: number | null;
  actualTotalTokens: number | null;

  measurementMethod: TokenMeasurementMethod;
  isActual: boolean;
  hasMixedEstimate: boolean;
  measurementLabel: string;
};

/**
 * Fallback heuristic estimator only. Never presented as an exact token count.
 */
export function estimateTokensHeuristic(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.ceil(trimmed.length / 4);
}

function isValidTokenNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * Unified token accounting preferring actual usage returned by provider APIs
 * (or provider count APIs when supplied), falling back to clearly labeled char/4 heuristics
 * only for unmeasured values.
 */
export function accountTokenUsage(options: {
  requestId?: string;
  timestamp?: number;
  provider: string;
  modelId: string;
  taskCategory?: string;
  routingLevel: "L0" | "L1" | "L2" | "L5";
  fallbackUsed?: boolean;
  providerUsage?: ProviderReportedUsage | undefined;
  providerCountApiInputTokens?: number | undefined;
  promptText: string;
  historyText?: string;
  toolText?: string;
  responseText?: string;
}): TokenUsageAccounting {
  const {
    requestId = crypto.randomUUID(),
    timestamp = Date.now(),
    provider,
    modelId,
    taskCategory = "general",
    routingLevel,
    fallbackUsed = false,
    providerUsage,
    providerCountApiInputTokens,
    promptText,
    historyText = "",
    toolText = "",
    responseText = "",
  } = options;

  const estimatedPromptTokens = estimateTokensHeuristic(promptText);
  const estimatedHistoryTokens = estimateTokensHeuristic(historyText);
  const estimatedToolTokens = toolText.trim() ? estimateTokensHeuristic(toolText) : null;
  const estimatedInputTokens =
    estimatedPromptTokens + estimatedHistoryTokens + (estimatedToolTokens ?? 0);
  const estimatedOutputTokens = estimateTokensHeuristic(responseText);
  const estimatedTotalTokens = estimatedInputTokens + estimatedOutputTokens;

  const rawActualInput = isValidTokenNumber(providerUsage?.inputTokens)
    ? Math.round(providerUsage.inputTokens)
    : null;
  const rawActualOutput = isValidTokenNumber(providerUsage?.outputTokens)
    ? Math.round(providerUsage.outputTokens)
    : null;
  const rawActualTotal = isValidTokenNumber(providerUsage?.totalTokens)
    ? Math.round(providerUsage.totalTokens)
    : rawActualInput !== null && rawActualOutput !== null
      ? rawActualInput + rawActualOutput
      : null;

  const countApiInput =
    rawActualInput === null && isValidTokenNumber(providerCountApiInputTokens)
      ? Math.round(providerCountApiInputTokens)
      : null;

  const cachedInputTokens = isValidTokenNumber(providerUsage?.inputTokenDetails?.cacheReadTokens)
    ? Math.round(providerUsage.inputTokenDetails.cacheReadTokens)
    : null;
  const reasoningTokens = isValidTokenNumber(providerUsage?.outputTokenDetails?.reasoningTokens)
    ? Math.round(providerUsage.outputTokenDetails.reasoningTokens)
    : null;

  const hasProviderActual = rawActualInput !== null && rawActualOutput !== null;
  const hasCountApi = countApiInput !== null;
  const hasPartialActual =
    !hasProviderActual && (rawActualInput !== null || rawActualOutput !== null);

  const measurementMethod: TokenMeasurementMethod = hasProviderActual
    ? "provider-actual"
    : hasCountApi
      ? "provider-count-api"
      : "heuristic-char-4";

  const isActual = hasProviderActual;
  const hasMixedEstimate = hasPartialActual || (hasCountApi && rawActualOutput === null);

  const inputTokens = rawActualInput ?? countApiInput ?? estimatedInputTokens;
  const outputTokens = rawActualOutput ?? estimatedOutputTokens;
  const totalTokens = rawActualTotal ?? inputTokens + outputTokens;

  const measurementLabel = hasProviderActual
    ? "Actual (provider usage)"
    : hasCountApi
      ? "Provider count API (input) + heuristic output estimate"
      : hasPartialActual
        ? "Partially measured + heuristic estimate"
        : "Estimated (~char/4 heuristic fallback)";

  return {
    requestId,
    timestamp,
    provider,
    modelId,
    taskCategory,
    routingLevel,
    fallbackUsed,

    inputTokens,
    outputTokens,
    totalTokens,

    cachedInputTokens,
    reasoningTokens,
    promptTokens: estimatedPromptTokens,
    historyTokens: estimatedHistoryTokens,
    toolTokens: estimatedToolTokens,

    estimatedInputTokens,
    estimatedOutputTokens,
    estimatedTotalTokens,

    actualInputTokens: rawActualInput ?? countApiInput,
    actualOutputTokens: rawActualOutput,
    actualTotalTokens: rawActualTotal,

    measurementMethod,
    isActual,
    hasMixedEstimate,
    measurementLabel,
  };
}
