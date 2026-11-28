import { describe, expect, it, vi } from "vitest";

import { geminiProviderAdapter } from "@/lib/providers/gemini.server";
import { getOllamaBaseUrl, ollamaProviderAdapter } from "@/lib/providers/ollama.server";
import { openAiProviderAdapter } from "@/lib/providers/openai.server";
import { openRouterProviderAdapter } from "@/lib/providers/openrouter.server";
import {
  classifyProviderError,
  type ProviderDiscoveryContext,
} from "@/lib/providers/provider-types.server";

function makeCtx(overrides: Partial<ProviderDiscoveryContext> = {}): ProviderDiscoveryContext {
  return {
    localOnly: false,
    allowPaidModels: false,
    fetchImpl: vi.fn(
      async () => new Response("unmocked", { status: 500 }),
    ) as unknown as typeof fetch,
    env: {},
    ...overrides,
  };
}

describe("Provider Adapters", () => {
  it("discovers Ollama tags, running ps models, version, and capabilities", async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.endsWith("/api/tags")) {
        return new Response(
          JSON.stringify({
            models: [
              {
                name: "qwen2.5:7b",
                size: 4.7 * 1024 * 1024 * 1024,
                details: { parameter_size: "7.6B", quantization_level: "Q4_K_M" },
              },
              {
                name: "qwen2.5vl:3b",
                size: 3.2 * 1024 * 1024 * 1024,
                details: { parameter_size: "3.8B", quantization_level: "Q4_K_M" },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (target.endsWith("/api/ps")) {
        return new Response(
          JSON.stringify({
            models: [
              {
                name: "qwen2.5:7b",
                size: 4.7 * 1024 * 1024 * 1024,
                size_vram: 4.9 * 1024 * 1024 * 1024,
                context_length: 8192,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (target.endsWith("/api/version")) {
        return new Response(JSON.stringify({ version: "0.6.5" }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const result = await ollamaProviderAdapter.discover(
      makeCtx({
        fetchImpl: mockFetch,
        env: { OLLAMA_BASE_URL: "http://127.0.0.1:11434/" },
      }),
    );

    expect(getOllamaBaseUrl({ OLLAMA_BASE_URL: "http://127.0.0.1:11434/" })).toBe(
      "http://127.0.0.1:11434",
    );
    expect(result.status.reachable).toBe(true);
    expect(result.status.version).toBe("0.6.5");
    expect(result.status.runningModelsCount).toBe(1);

    const qwen7b = result.models.find((m) => m.modelId === "qwen2.5:7b");
    const qwenVl = result.models.find((m) => m.modelId === "qwen2.5vl:3b");
    expect(qwen7b?.running).toBe(true);
    expect(qwen7b?.quantization).toBe("Q4_K_M");
    expect(qwen7b?.parameterSizeLabel).toBe("7.6B");
    expect(qwen7b?.supportsVision).toBe(false);
    expect(qwen7b?.supportsToolCalling).toBe(true);
    expect(qwen7b?.tier).toBe("free-local");

    expect(qwenVl?.supportsVision).toBe(true);
    expect(qwenVl?.capabilities).toContain("vision");
  });

  it("reports Ollama unreachable cleanly when daemon is offline", async () => {
    const offlineFetch = vi.fn(async () => {
      throw new Error("connect ECONNREFUSED 127.0.0.1:11434");
    }) as unknown as typeof fetch;

    const result = await ollamaProviderAdapter.discover(makeCtx({ fetchImpl: offlineFetch }));

    expect(result.status.reachable).toBe(false);
    expect(result.status.statusLabel).toBe("Offline / Unreachable");
    expect(result.models).toHaveLength(0);
  });

  it("distinguishes Google Gemini free-tier vs paid models and enforces credentials/privacy", async () => {
    const unconfigured = await geminiProviderAdapter.discover(makeCtx({ env: {} }));
    expect(unconfigured.status.configured).toBe(false);
    expect(unconfigured.models.every((m) => !m.available)).toBe(true);

    const configuredDefault = await geminiProviderAdapter.discover(
      makeCtx({ env: { GEMINI_API_KEY: "AIza-test-key" }, allowPaidModels: false }),
    );
    expect(configuredDefault.status.configured).toBe(true);
    expect(configuredDefault.status.reachable).toBe(true);

    const flashFree = configuredDefault.models.find((m) => m.modelId === "gemini-2.5-flash");
    const proPaid = configuredDefault.models.find((m) => m.modelId === "gemini-2.5-pro");
    expect(flashFree?.tier).toBe("free-cloud");
    expect(flashFree?.available).toBe(true);
    expect(proPaid?.tier).toBe("paid");
    expect(proPaid?.available).toBe(false);
    expect(proPaid?.availabilityStatus).toBe("requires-paid-opt-in");

    const optedIn = await geminiProviderAdapter.discover(
      makeCtx({ env: { GOOGLE_GENERATIVE_AI_API_KEY: "AIza-test-key" }, allowPaidModels: true }),
    );
    expect(optedIn.models.find((m) => m.modelId === "gemini-2.5-pro")?.available).toBe(true);

    const privacyBlocked = await geminiProviderAdapter.discover(
      makeCtx({ env: { GEMINI_API_KEY: "AIza-test-key" }, localOnly: true, allowPaidModels: true }),
    );
    expect(privacyBlocked.status.statusLabel).toBe("Blocked (Local-Only)");
    expect(privacyBlocked.models.every((m) => m.availabilityStatus === "blocked-by-privacy")).toBe(
      true,
    );
  });

  it("dynamically reads OpenRouter catalogue and verifies zero pricing for free models", async () => {
    const missingKey = await openRouterProviderAdapter.discover(makeCtx({ env: {} }));
    expect(missingKey.status.configured).toBe(false);
    expect(
      missingKey.models.every((m) => !m.available && m.availabilityStatus === "unavailable"),
    ).toBe(true);

    const invalidKeyFetch = vi.fn(
      async () => new Response("Unauthorized", { status: 401 }),
    ) as unknown as typeof fetch;
    const invalidKey = await openRouterProviderAdapter.discover(
      makeCtx({ fetchImpl: invalidKeyFetch, env: { OPENROUTER_API_KEY: "bad-key" } }),
    );
    expect(invalidKey.status.reachable).toBe(false);
    expect(invalidKey.status.statusLabel).toBe("Invalid Credentials");

    const catalogueFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                id: "qwen/qwen3-coder:free",
                name: "Qwen3 Coder Free",
                context_length: 262144,
                pricing: { prompt: "0", completion: "0" },
                architecture: { input_modalities: ["text"] },
                supported_parameters: ["tools", "structured_outputs"],
              },
              {
                id: "sneaky/fake:free",
                name: "Not Actually Free",
                context_length: 8192,
                pricing: { prompt: "0.0001", completion: "0.0002" },
              },
              {
                id: "anthropic/claude-sonnet-4",
                name: "Claude Sonnet 4",
                context_length: 200000,
                pricing: { prompt: "0.000003", completion: "0.000015" },
              },
            ],
          }),
          { status: 200 },
        ),
    ) as unknown as typeof fetch;

    const defaultDiscover = await openRouterProviderAdapter.discover(
      makeCtx({
        fetchImpl: catalogueFetch,
        env: { OPENROUTER_API_KEY: "sk-or-test" },
        allowPaidModels: false,
      }),
    );

    const verifiedFree = defaultDiscover.models.find((m) => m.modelId === "qwen/qwen3-coder:free");
    const paidButTaggedFree = defaultDiscover.models.find((m) => m.modelId === "sneaky/fake:free");
    const paidSonnet = defaultDiscover.models.find(
      (m) => m.modelId === "anthropic/claude-sonnet-4",
    );

    expect(verifiedFree?.tier).toBe("free-cloud");
    expect(verifiedFree?.available).toBe(true);
    expect(verifiedFree?.supportsToolCalling).toBe(true);
    // Paid models are excluded from default free-first discovery unless allowPaidModels is true
    expect(paidButTaggedFree).toBeUndefined();
    expect(paidSonnet).toBeUndefined();

    const paidOptInDiscover = await openRouterProviderAdapter.discover(
      makeCtx({
        fetchImpl: catalogueFetch,
        env: { OPENROUTER_API_KEY: "sk-or-test" },
        allowPaidModels: true,
      }),
    );
    const fakeFreeUnderOptIn = paidOptInDiscover.models.find(
      (m) => m.modelId === "sneaky/fake:free",
    );
    const sonnetUnderOptIn = paidOptInDiscover.models.find(
      (m) => m.modelId === "anthropic/claude-sonnet-4",
    );
    expect(fakeFreeUnderOptIn?.tier).toBe("paid");
    expect(sonnetUnderOptIn?.tier).toBe("paid");
    expect(sonnetUnderOptIn?.available).toBe(true);
  });

  it("enforces strict opt-in on OpenAI paid adapter", async () => {
    const defaultRes = await openAiProviderAdapter.discover(
      makeCtx({ env: { OPENAI_API_KEY: "sk-openai-test" }, allowPaidModels: false }),
    );
    expect(
      defaultRes.models.every(
        (m) => !m.available && m.availabilityStatus === "requires-paid-opt-in",
      ),
    ).toBe(true);
    expect(
      openAiProviderAdapter.createLanguageModel(
        defaultRes.models[0]!,
        makeCtx({ env: { OPENAI_API_KEY: "sk-openai-test" }, allowPaidModels: false }),
      ),
    ).toBeNull();

    const optedInRes = await openAiProviderAdapter.discover(
      makeCtx({ env: { OPENAI_API_KEY: "sk-openai-test" }, allowPaidModels: true }),
    );
    expect(optedInRes.models.some((m) => m.available)).toBe(true);
    expect(
      openAiProviderAdapter.createLanguageModel(
        optedInRes.models[0]!,
        makeCtx({ env: { OPENAI_API_KEY: "sk-openai-test" }, allowPaidModels: true }),
      ),
    ).not.toBeNull();
  });

  it("classifies provider errors for controlled fallback without leaking credentials", () => {
    expect(classifyProviderError({ statusCode: 429, message: "Too Many Requests" })).toMatchObject({
      category: "rate-limit",
      retryable: true,
    });
    expect(
      classifyProviderError({ statusCode: 401, message: "Invalid key sk-secret-123" }),
    ).toEqual({
      category: "auth",
      retryable: true,
      message: "Provider authentication failed (missing or invalid server API credential).",
    });
    expect(classifyProviderError(new Error("Request timed out (ETIMEDOUT)"))).toMatchObject({
      category: "timeout",
      retryable: true,
    });
    expect(
      classifyProviderError({ statusCode: 400, message: "Context length exceeded" }),
    ).toMatchObject({
      category: "bad-request",
      retryable: false,
    });
    expect(classifyProviderError(new Error("fetch failed ECONNREFUSED"))).toMatchObject({
      category: "unavailable",
      retryable: true,
    });
  });
});
