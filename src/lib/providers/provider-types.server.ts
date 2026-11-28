import type { LanguageModel } from "ai";

import type {
  ModelDescriptor,
  ModelProviderId,
  ProviderConnectionStatus,
} from "../l-escanor-model-types";

export type ProviderDiscoveryContext = {
  localOnly: boolean;
  allowPaidModels: boolean;
  fetchImpl: typeof fetch;
  env: Record<string, string | undefined>;
};

export type ProviderDiscoveryResult = {
  provider: ModelProviderId;
  status: ProviderConnectionStatus;
  models: ModelDescriptor[];
};

export interface ModelProviderAdapter {
  id: ModelProviderId;
  label: string;
  locality: "local" | "cloud";
  discover(context: ProviderDiscoveryContext): Promise<ProviderDiscoveryResult>;
  createLanguageModel(
    descriptor: ModelDescriptor,
    context: ProviderDiscoveryContext,
    options?: { temperature?: number; numCtx?: number },
  ): LanguageModel | null;
}

export type ProviderErrorCategory =
  "rate-limit" | "auth" | "timeout" | "unavailable" | "bad-request" | "unknown";

export type ClassifiedProviderError = {
  category: ProviderErrorCategory;
  retryable: boolean;
  message: string;
};

/**
 * Classifies provider failures safely without leaking API keys or sensitive headers.
 */
export function classifyProviderError(error: unknown): ClassifiedProviderError {
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Unknown provider error";
  const lower = rawMessage.toLowerCase();

  const statusCode =
    typeof error === "object" && error !== null && "statusCode" in error
      ? Number((error as { statusCode?: unknown }).statusCode)
      : typeof error === "object" && error !== null && "status" in error
        ? Number((error as { status?: unknown }).status)
        : undefined;

  if (
    statusCode === 429 ||
    /\b(429|rate[ -]?limit|quota|too many requests|resource_exhausted)\b/i.test(lower)
  ) {
    return {
      category: "rate-limit",
      retryable: true,
      message: "Provider rate limit or free-tier quota reached.",
    };
  }

  if (
    statusCode === 401 ||
    statusCode === 403 ||
    /\b(401|403|unauthorized|invalid api key|api key not valid|authentication|permission denied)\b/i.test(
      lower,
    )
  ) {
    return {
      category: "auth",
      retryable: true,
      message: "Provider authentication failed (missing or invalid server API credential).",
    };
  }

  if (
    /\b(timeout|timed out|aborted|abort|etimedout)\b/i.test(lower) ||
    (error instanceof Error && error.name === "AbortError")
  ) {
    return {
      category: "timeout",
      retryable: true,
      message: "Provider request timed out.",
    };
  }

  if (
    statusCode === 400 ||
    /\b(400|invalid argument|context length|too large|unsupported)\b/i.test(lower)
  ) {
    return {
      category: "bad-request",
      retryable: false,
      message: "Request parameters or context exceeded model limits.",
    };
  }

  if (
    statusCode === 404 ||
    statusCode === 502 ||
    statusCode === 503 ||
    /\b(econnrefused|enotfound|fetch failed|connect|unavailable|model .* not found|503|502)\b/i.test(
      lower,
    )
  ) {
    return {
      category: "unavailable",
      retryable: true,
      message: "Model provider is currently unreachable or model is unavailable.",
    };
  }

  return {
    category: "unknown",
    retryable: true,
    message: "Provider could not complete the request.",
  };
}

export async function fetchJsonWithTimeout<T>(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs = 1500,
  init?: RequestInit,
): Promise<{ ok: true; data: T } | { ok: false; status: number | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      ...init,
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false, status: response.status };
    }
    const data = (await response.json()) as T;
    return { ok: true, data };
  } catch {
    return { ok: false, status: null };
  } finally {
    clearTimeout(timer);
  }
}
