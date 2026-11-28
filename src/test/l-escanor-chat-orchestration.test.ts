import { describe, expect, it } from "vitest";
import { MockLanguageModelV3, simulateReadableStream } from "ai/test";

import { handleEscanorChat } from "@/lib/l-escanor-chat.server";
import type { ModelDescriptor } from "@/lib/l-escanor-model-types";
import type { RouteMetadata } from "@/lib/l-escanor-types";
import type { ModelProviderAdapter } from "@/lib/providers/provider-types.server";

type ParsedSseChunk = {
  type: string;
  delta?: string;
  messageMetadata?: RouteMetadata;
  errorText?: string;
};

async function readSseChunks(response: Response): Promise<ParsedSseChunk[]> {
  const raw = await response.text();
  const chunks: ParsedSseChunk[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith("data: ")) continue;
    const payload = line.slice(6).trim();
    if (!payload || payload === "[DONE]") continue;
    chunks.push(JSON.parse(payload) as ParsedSseChunk);
  }
  return chunks;
}

function makeChatRequest(body: Record<string, unknown>) {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      threadId: "thread-test-1",
      ...body,
    }),
  });
}

function makeTextUserMessages(prompt: string) {
  return [
    {
      id: "msg-user-1",
      role: "user",
      parts: [{ type: "text", text: prompt }],
    },
  ];
}

function successMockModel(reply: string) {
  return new MockLanguageModelV3({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "text-start", id: "t1" },
          { type: "text-delta", id: "t1", delta: reply },
          { type: "text-end", id: "t1" },
          {
            type: "finish",
            finishReason: { unified: "stop", raw: "stop" },
            usage: {
              inputTokens: { total: 14, noCache: 14, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 8, text: 8, reasoning: 0 },
            },
          },
        ],
      }),
    }),
  });
}

function failingStreamMockModel(errorText: string) {
  return new MockLanguageModelV3({
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [{ type: "error", error: new Error(errorText) }],
      }),
    }),
  });
}

function buildTestAdapters(options: {
  localDescriptor?: ModelDescriptor;
  freeCloudDescriptor?: ModelDescriptor;
  paidDescriptor?: ModelDescriptor;
  localModel?: () => MockLanguageModelV3;
  freeCloudModel?: () => MockLanguageModelV3;
  paidModel?: () => MockLanguageModelV3;
}): ModelProviderAdapter[] {
  const adapters: ModelProviderAdapter[] = [
    {
      id: "ollama",
      label: "Ollama (Local)",
      locality: "local",
      discover: async () => ({
        provider: "ollama",
        status: {
          provider: "ollama",
          label: "Ollama (Local)",
          locality: "local",
          configured: true,
          reachable: Boolean(options.localDescriptor),
          statusLabel: options.localDescriptor ? "Connected" : "Unreachable",
          detail: "test",
        },
        models: options.localDescriptor ? [options.localDescriptor] : [],
      }),
      createLanguageModel: () => (options.localModel ? options.localModel() : null),
    },
    {
      id: "google",
      label: "Google Gemini API",
      locality: "cloud",
      discover: async (ctx) => {
        if (!options.freeCloudDescriptor) {
          return {
            provider: "google",
            status: {
              provider: "google",
              label: "Google Gemini API",
              locality: "cloud",
              configured: false,
              reachable: false,
              statusLabel: "Not Configured",
              detail: "not configured",
            },
            models: [],
          };
        }
        const blocked = ctx.localOnly;
        return {
          provider: "google",
          status: {
            provider: "google",
            label: "Google Gemini API",
            locality: "cloud",
            configured: true,
            reachable: !blocked,
            statusLabel: blocked ? "Blocked (Local-Only)" : "Configured",
            detail: "test",
          },
          models: [
            {
              ...options.freeCloudDescriptor,
              available: !blocked,
              availabilityStatus: blocked ? "blocked-by-privacy" : "available",
            },
          ],
        };
      },
      createLanguageModel: () => (options.freeCloudModel ? options.freeCloudModel() : null),
    },
    {
      id: "openai",
      label: "OpenAI (Paid)",
      locality: "cloud",
      discover: async (ctx) => ({
        provider: "openai",
        status: {
          provider: "openai",
          label: "OpenAI (Paid)",
          locality: "cloud",
          configured: Boolean(options.paidDescriptor),
          reachable: Boolean(options.paidDescriptor && !ctx.localOnly && ctx.allowPaidModels),
          statusLabel: "Test",
          detail: "test",
        },
        models: options.paidDescriptor
          ? [
              {
                ...options.paidDescriptor,
                available: !ctx.localOnly && ctx.allowPaidModels,
                availabilityStatus: ctx.localOnly
                  ? "blocked-by-privacy"
                  : ctx.allowPaidModels
                    ? "available"
                    : "requires-paid-opt-in",
              },
            ]
          : [],
      }),
      createLanguageModel: (descriptor, ctx) =>
        !ctx.localOnly && ctx.allowPaidModels && options.paidModel ? options.paidModel() : null,
    },
  ];
  return adapters;
}

const LOCAL_QWEN: ModelDescriptor = {
  id: "ollama:qwen2.5:7b",
  modelId: "qwen2.5:7b",
  displayName: "qwen2.5:7b (Ollama Local)",
  provider: "ollama",
  locality: "local",
  tier: "free-local",
  capabilities: ["text", "coding", "reasoning", "streaming"],
  supportsVision: false,
  supportsToolCalling: true,
  supportsStreaming: true,
  contextWindow: 8192,
  sizeBytes: 4.5 * 1024 ** 3,
  available: true,
  availabilityStatus: "available",
  availabilityReason: "Fits 6 GB VRAM",
  privacy: "local-only",
  costLabel: "$0.00 API fee",
};

const FREE_GEMINI: ModelDescriptor = {
  id: "google:gemini-2.5-flash",
  modelId: "gemini-2.5-flash",
  displayName: "Gemini 2.5 Flash (Free Tier)",
  provider: "google",
  locality: "cloud",
  tier: "free-cloud",
  capabilities: ["text", "vision", "coding", "streaming"],
  supportsVision: true,
  supportsToolCalling: true,
  supportsStreaming: true,
  contextWindow: 1_048_576,
  available: true,
  availabilityStatus: "available",
  availabilityReason: "Free tier configured",
  privacy: "cloud-provider",
  costLabel: "$0.00 free tier",
};

const PAID_OPENAI: ModelDescriptor = {
  id: "openai:gpt-4o-mini",
  modelId: "gpt-4o-mini",
  displayName: "GPT-4o mini (OpenAI Paid)",
  provider: "openai",
  locality: "cloud",
  tier: "paid",
  capabilities: ["text", "vision", "coding", "streaming"],
  supportsVision: true,
  supportsToolCalling: true,
  supportsStreaming: true,
  contextWindow: 128_000,
  available: true,
  availabilityStatus: "available",
  availabilityReason: "Paid model",
  privacy: "cloud-provider",
  costLabel: "Paid API",
};

describe("Chat Server Orchestration & Streaming Fallback", () => {
  it("resolves simple deterministic queries at L0 without invoking any LLM", async () => {
    const response = await handleEscanorChat(
      makeChatRequest({ messages: makeTextUserMessages("25 * 4") }),
      { adapters: buildTestAdapters({}), skipGpuProbe: true },
    );

    expect(response.status).toBe(200);
    const chunks = await readSseChunks(response);
    const text = chunks
      .filter((c) => c.type === "text-delta")
      .map((c) => c.delta ?? "")
      .join("");
    expect(text).toContain("100");

    const finish = chunks.find((c) => c.type === "finish");
    expect(finish?.messageMetadata?.level).toBe("L0");
    expect(finish?.messageMetadata?.provider).toBe("deterministic");
    expect(finish?.messageMetadata?.estimatedCostUsd).toBe(0);
  });

  it("streams local Ollama first and attaches measured token usage + local metadata", async () => {
    const adapters = buildTestAdapters({
      localDescriptor: LOCAL_QWEN,
      freeCloudDescriptor: FREE_GEMINI,
      localModel: () => successMockModel("Answered locally via Qwen."),
      freeCloudModel: () => successMockModel("Should not reach cloud."),
    });

    const response = await handleEscanorChat(
      makeChatRequest({
        messages: makeTextUserMessages("Explain event delegation in TypeScript"),
        policy: { localOnly: false, allowPaidModels: false },
      }),
      { adapters, skipGpuProbe: true },
    );

    expect(response.status).toBe(200);
    const chunks = await readSseChunks(response);
    const text = chunks
      .filter((c) => c.type === "text-delta")
      .map((c) => c.delta ?? "")
      .join("");
    expect(text).toBe("Answered locally via Qwen.");

    const finish = chunks.find((c) => c.type === "finish");
    expect(finish?.messageMetadata?.level).toBe("L1");
    expect(finish?.messageMetadata?.provider).toBe("ollama");
    expect(finish?.messageMetadata?.modelId).toBe("qwen2.5:7b");
    expect(finish?.messageMetadata?.locality).toBe("local");
    expect(finish?.messageMetadata?.pricingTier).toBe("free-local");
    expect(finish?.messageMetadata?.measuredInputTokens).toBe(14);
    expect(finish?.messageMetadata?.measuredOutputTokens).toBe(8);
    expect(finish?.messageMetadata?.cloudDataNotice).toBeUndefined();
  });

  it("performs controlled pre-text fallback from local Ollama to free cloud without using paid models", async () => {
    const adapters = buildTestAdapters({
      localDescriptor: LOCAL_QWEN,
      freeCloudDescriptor: FREE_GEMINI,
      paidDescriptor: PAID_OPENAI,
      localModel: () => failingStreamMockModel("connect ECONNREFUSED 127.0.0.1:11434"),
      freeCloudModel: () => successMockModel("Recovered on Gemini Free Tier."),
      paidModel: () => successMockModel("Forbidden paid fallback."),
    });

    const response = await handleEscanorChat(
      makeChatRequest({
        messages: makeTextUserMessages("Compare REST and GraphQL concisely"),
        policy: { localOnly: false, allowPaidModels: false },
      }),
      { adapters, skipGpuProbe: true },
    );

    expect(response.status).toBe(200);
    const chunks = await readSseChunks(response);
    const text = chunks
      .filter((c) => c.type === "text-delta")
      .map((c) => c.delta ?? "")
      .join("");
    expect(text).toBe("Recovered on Gemini Free Tier.");

    const finish = chunks.find((c) => c.type === "finish");
    expect(finish?.messageMetadata?.level).toBe("L2");
    expect(finish?.messageMetadata?.provider).toBe("google");
    expect(finish?.messageMetadata?.pricingTier).toBe("free-cloud");
    expect(finish?.messageMetadata?.fallbackAttempts?.length).toBe(1);
    expect(finish?.messageMetadata?.cloudDataNotice).toContain("google");
  });

  it("blocks cloud fallback under localOnly privacy mode and rejects unauthorized paid selections", async () => {
    const adapters = buildTestAdapters({
      freeCloudDescriptor: FREE_GEMINI,
      paidDescriptor: PAID_OPENAI,
      freeCloudModel: () => successMockModel("Should never execute under localOnly."),
      paidModel: () => successMockModel("Should never execute without opt-in."),
    });

    const localOnlyResponse = await handleEscanorChat(
      makeChatRequest({
        messages: makeTextUserMessages("Draft an architecture RFC"),
        policy: { localOnly: true, allowPaidModels: false },
      }),
      { adapters, skipGpuProbe: true },
    );
    expect(localOnlyResponse.status).toBe(503);

    const paidBlockedResponse = await handleEscanorChat(
      makeChatRequest({
        messages: makeTextUserMessages("Draft an architecture RFC"),
        policy: {
          localOnly: false,
          allowPaidModels: false,
          preferredModelId: "openai:gpt-4o-mini",
        },
      }),
      { adapters, skipGpuProbe: true },
    );
    expect(paidBlockedResponse.status).toBe(403);
  });

  it("never falls back silently to paid models when all eligible free models fail", async () => {
    const adapters = buildTestAdapters({
      localDescriptor: LOCAL_QWEN,
      paidDescriptor: PAID_OPENAI,
      localModel: () => failingStreamMockModel("429 Rate limit reached"),
      paidModel: () => successMockModel("Must not silently spend money."),
    });

    const response = await handleEscanorChat(
      makeChatRequest({
        messages: makeTextUserMessages("Summarize quantum computing"),
        policy: { localOnly: false, allowPaidModels: false },
      }),
      { adapters, skipGpuProbe: true },
    );

    const chunks = await readSseChunks(response);
    const text = chunks
      .filter((c) => c.type === "text-delta")
      .map((c) => c.delta ?? "")
      .join("");
    expect(text).toBe("");
    const errChunk = chunks.find((c) => c.type === "error");
    expect(errChunk?.errorText).toContain("All eligible models failed");
  });
});
