import { describe, expect, it, vi } from "vitest";
import { MockLanguageModelV3, simulateReadableStream } from "ai/test";

import { handleEscanorChat } from "@/lib/l-escanor-chat.server";
import type { ModelDescriptor } from "@/lib/l-escanor-model-types";
import {
  calculateModelRequestCost,
  resolveDescriptorPricing,
  resolveModelPricing,
} from "@/lib/l-escanor-pricing";
import { accountTokenUsage, estimateTokensHeuristic } from "@/lib/l-escanor-token-accounting";
import type { RouteMetadata } from "@/lib/l-escanor-types";
import { openRouterProviderAdapter } from "@/lib/providers/openrouter.server";
import type { ModelProviderAdapter } from "@/lib/providers/provider-types.server";

async function readFinishMetadata(response: Response): Promise<RouteMetadata | undefined> {
  const raw = await response.text();
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith("data: ")) continue;
    const payload = line.slice(6).trim();
    if (!payload || payload === "[DONE]") continue;
    const parsed = JSON.parse(payload) as { type: string; messageMetadata?: RouteMetadata };
    if (parsed.type === "finish") return parsed.messageMetadata;
  }
  return undefined;
}

describe("Unified Token Accounting & Pricing Registry", () => {
  it("parses actual provider usage including cached input and reasoning tokens", () => {
    const result = accountTokenUsage({
      requestId: "req-1",
      provider: "openrouter",
      modelId: "anthropic/claude-sonnet-4",
      taskCategory: "coding",
      routingLevel: "L5",
      providerUsage: {
        inputTokens: 2000,
        outputTokens: 500,
        totalTokens: 2500,
        inputTokenDetails: {
          noCacheTokens: 1200,
          cacheReadTokens: 800,
          cacheWriteTokens: 0,
        },
        outputTokenDetails: {
          textTokens: 350,
          reasoningTokens: 150,
        },
      },
      promptText: "Implement Dijkstra shortest path",
      historyText: "Earlier turn",
      responseText: "Here is the implementation...",
    });

    expect(result.isActual).toBe(true);
    expect(result.hasMixedEstimate).toBe(false);
    expect(result.measurementMethod).toBe("provider-actual");
    expect(result.inputTokens).toBe(2000);
    expect(result.outputTokens).toBe(500);
    expect(result.totalTokens).toBe(2500);
    expect(result.cachedInputTokens).toBe(800);
    expect(result.reasoningTokens).toBe(150);
    expect(result.actualTotalTokens).toBe(2500);
  });

  it("falls back cleanly to clearly labeled char/4 heuristics when provider usage is missing", () => {
    const promptText = "Explain closures cleanly.";
    const responseText = "Closures capture lexical variables.";
    const result = accountTokenUsage({
      provider: "ollama",
      modelId: "qwen2.5:7b",
      routingLevel: "L1",
      promptText,
      responseText,
    });

    expect(result.isActual).toBe(false);
    expect(result.measurementMethod).toBe("heuristic-char-4");
    expect(result.actualInputTokens).toBeNull();
    expect(result.actualOutputTokens).toBeNull();
    expect(result.inputTokens).toBe(estimateTokensHeuristic(promptText));
    expect(result.outputTokens).toBe(estimateTokensHeuristic(responseText));
    expect(result.measurementLabel).toContain("Estimated");
  });

  it("identifies partial provider count API or mixed actual/estimate without silent conflation", () => {
    const result = accountTokenUsage({
      provider: "google",
      modelId: "gemini-2.5-flash",
      routingLevel: "L2",
      providerCountApiInputTokens: 320,
      promptText: "Count tokens example",
      responseText: "Output text here.",
    });

    expect(result.measurementMethod).toBe("provider-count-api");
    expect(result.isActual).toBe(false);
    expect(result.hasMixedEstimate).toBe(true);
    expect(result.inputTokens).toBe(320);
    expect(result.outputTokens).toBe(estimateTokensHeuristic("Output text here."));
  });

  it("handles pricing classifications, local operating cost disclaimer, and unknown pricing safety", () => {
    const localPricing = resolveModelPricing({
      provider: "ollama",
      modelId: "qwen2.5:7b",
      tier: "free-local",
    });
    expect(localPricing.classification).toBe("free-local");
    const localCost = calculateModelRequestCost({
      pricing: localPricing,
      inputTokens: 1000,
      outputTokens: 500,
      usageIsActual: true,
    });
    expect(localCost.totalCostUsd).toBe(0);
    expect(localCost.status).toBe("free-local");
    expect(localCost.operatingCostNote).toContain("electricity");

    // Paid model without verified account rates MUST report unknown cost, never $0.00 free
    const unknownOpenAiPricing = resolveModelPricing({
      provider: "openai",
      modelId: "gpt-4o-mini",
      tier: "paid",
    });
    expect(unknownOpenAiPricing.confidence).toBe("unknown");
    const unknownCost = calculateModelRequestCost({
      pricing: unknownOpenAiPricing,
      inputTokens: 1000,
      outputTokens: 500,
      usageIsActual: true,
    });
    expect(unknownCost.totalCostUsd).toBeNull();
    expect(unknownCost.status).toBe("unknown");
    expect(unknownCost.unknownReason).toContain("never treated as free");
  });

  it("computes standard and cached-input token costs accurately for verified paid pricing", () => {
    const customPricing = resolveModelPricing({
      provider: "openai",
      modelId: "custom-model",
      customRates: {
        inputPricePerMillion: 2.0,
        cachedInputPricePerMillion: 0.5,
        outputPricePerMillion: 10.0,
        additionalChargeUsd: 0.001,
        source: "Verified rate sheet",
      },
    });

    const cost = calculateModelRequestCost({
      pricing: customPricing,
      inputTokens: 1_000_000,
      cachedInputTokens: 400_000, // 600k non-cached * $2 ($1.20) + 400k cached * $0.5 ($0.20) = $1.40
      outputTokens: 500_000, // 500k * $10 = $5.00
      usageIsActual: true,
    });

    expect(cost.status).toBe("known");
    expect(cost.inputCostUsd).toBeCloseTo(1.2, 6);
    expect(cost.cachedInputCostUsd).toBeCloseTo(0.2, 6);
    expect(cost.outputCostUsd).toBeCloseTo(5.0, 6);
    expect(cost.additionalChargeUsd).toBeCloseTo(0.001, 6);
    expect(cost.totalCostUsd).toBeCloseTo(6.401, 6);
  });

  it("extracts live per-million and cached-input rates from OpenRouter /api/v1/models", async () => {
    const mockFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                id: "anthropic/claude-sonnet-4",
                name: "Claude Sonnet 4",
                context_length: 200000,
                pricing: {
                  prompt: "0.000003",
                  completion: "0.000015",
                  input_cache_read: "0.0000003",
                },
              },
            ],
          }),
          { status: 200 },
        ),
    ) as unknown as typeof fetch;

    const discovery = await openRouterProviderAdapter.discover({
      localOnly: false,
      allowPaidModels: true,
      fetchImpl: mockFetch,
      env: { OPENROUTER_API_KEY: "sk-or-test" },
    });

    const sonnet = discovery.models.find((m) => m.modelId === "anthropic/claude-sonnet-4");
    expect(sonnet?.pricing?.inputPricePerMillion).toBeCloseTo(3, 6);
    expect(sonnet?.pricing?.outputPricePerMillion).toBeCloseTo(15, 6);
    expect(sonnet?.pricing?.cachedInputPricePerMillion).toBeCloseTo(0.3, 6);
    expect(sonnet?.pricing?.pricingVersion).toBe("openrouter-live-catalogue");

    const calculated = calculateModelRequestCost({
      pricing: resolveDescriptorPricing(sonnet!),
      inputTokens: 200_000,
      cachedInputTokens: 100_000,
      outputTokens: 50_000,
      usageIsActual: true,
    });
    // 100k non-cached * $3/1M ($0.30) + 100k cached * $0.3/1M ($0.03) + 50k out * $15/1M ($0.75) = $1.08
    expect(calculated.totalCostUsd).toBeCloseTo(1.08, 6);
    expect(calculated.status).toBe("known");
  });

  it("emits complete token accounting, pricing status, and context metrics from handleEscanorChat", async () => {
    const paidDescriptor: ModelDescriptor = {
      id: "openrouter:paid/verified-model",
      modelId: "paid/verified-model",
      displayName: "Verified Paid Model",
      provider: "openrouter",
      locality: "cloud",
      tier: "paid",
      capabilities: ["text", "streaming"],
      supportsVision: false,
      supportsToolCalling: false,
      supportsStreaming: true,
      contextWindow: 32000,
      available: true,
      availabilityStatus: "available",
      availabilityReason: "Authorized paid test model",
      privacy: "cloud-provider",
      costLabel: "$2.00 / $8.00 per 1M",
      pricing: {
        inputPricePerMillion: 2,
        outputPricePerMillion: 8,
        cachedInputPricePerMillion: 0.5,
        currency: "USD",
        pricingSource: "OpenRouter test catalogue",
        lastVerifiedDate: "2026-11-28",
        pricingVersion: "openrouter-live-catalogue",
        confidence: "verified",
        classification: "paid",
      },
    };

    const adapters: ModelProviderAdapter[] = [
      {
        id: "openrouter",
        label: "OpenRouter",
        locality: "cloud",
        discover: async () => ({
          provider: "openrouter",
          status: {
            provider: "openrouter",
            label: "OpenRouter",
            locality: "cloud",
            configured: true,
            reachable: true,
            statusLabel: "Connected",
            detail: "ok",
          },
          models: [paidDescriptor],
        }),
        createLanguageModel: () =>
          new MockLanguageModelV3({
            doStream: async () => ({
              stream: simulateReadableStream({
                chunks: [
                  { type: "text-start", id: "t1" },
                  { type: "text-delta", id: "t1", delta: "Optimized reply." },
                  { type: "text-end", id: "t1" },
                  {
                    type: "finish",
                    finishReason: { unified: "stop", raw: "stop" },
                    usage: {
                      inputTokens: { total: 1000, noCache: 600, cacheRead: 400, cacheWrite: 0 },
                      outputTokens: { total: 250, text: 200, reasoning: 50 },
                    },
                  },
                ],
              }),
            }),
          }),
      },
    ];

    const res = await handleEscanorChat(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          threadId: "phase4-chat-1",
          policy: {
            localOnly: false,
            allowPaidModels: true,
            preferredModelId: "openrouter:paid/verified-model",
          },
          messages: [
            {
              id: "u1",
              role: "user",
              parts: [{ type: "text", text: "Explain CAP theorem briefly" }],
            },
          ],
        }),
      }),
      { adapters, skipGpuProbe: true },
    );

    expect(res.status).toBe(200);
    const meta = await readFinishMetadata(res);
    expect(meta?.tokenUsageSource).toBe("measured");
    expect(meta?.tokenMeasurementMethod).toBe("provider-actual");
    expect(meta?.measuredInputTokens).toBe(1000);
    expect(meta?.measuredOutputTokens).toBe(250);
    expect(meta?.cachedInputTokens).toBe(400);
    expect(meta?.reasoningTokens).toBe(50);
    expect(meta?.costStatus).toBe("known");
    // 600 * $2/1M ($0.0012) + 400 * $0.5/1M ($0.0002) + 250 * $8/1M ($0.002) = $0.0034
    expect(meta?.estimatedCostUsd).toBeCloseTo(0.0034, 6);
    expect(meta?.contextOptimization?.status).toBe("within-budget");
  });
});
