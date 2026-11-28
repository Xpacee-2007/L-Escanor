import { describe, expect, it, vi } from "vitest";

import {
  discoverModelCatalog,
  recommendModelForPrompt,
  selectPromptIntelligenceCandidates,
} from "@/lib/l-escanor-model-catalog.server";

describe("Model Catalog & Free-First Policy", () => {
  it("discovers Ollama models dynamically and annotates 6 GB VRAM budget", async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/api/tags")) {
        return new Response(
          JSON.stringify({
            models: [
              {
                name: "llama3.2:3b",
                size: 2.0 * 1024 * 1024 * 1024,
                details: { parameter_size: "3.2B" },
              },
              {
                name: "mixtral:8x7b",
                size: 26 * 1024 * 1024 * 1024,
                details: { parameter_size: "47B" },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const catalog = await discoverModelCatalog({
      fetchImpl: mockFetch,
      env: {},
    });

    expect(catalog.ollamaReachable).toBe(true);
    const llama = catalog.models.find((m) => m.modelId === "llama3.2:3b");
    const mixtral = catalog.models.find((m) => m.modelId === "mixtral:8x7b");
    expect(llama?.available).toBe(true);
    expect(llama?.tier).toBe("free-local");
    expect(llama?.availabilityReason).toContain("fits within 6 GB VRAM");
    expect(mixtral?.availabilityReason).toContain("may offload to system RAM");
  });

  it("discovers OpenRouter :free models and Google Gemini free tier when configured, while keeping paid models off by default", async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes("/api/tags")) {
        return new Response(JSON.stringify({ models: [] }), { status: 200 });
      }
      if (s.includes("openrouter.ai/api/v1/models")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: "meta-llama/llama-3.3-70b-instruct:free",
                name: "Llama 3.3 70B",
                context_length: 131072,
                pricing: { prompt: "0", completion: "0" },
              },
              {
                id: "openai/gpt-4o",
                name: "GPT-4o",
                context_length: 128000,
                pricing: { prompt: "0.000005", completion: "0.000015" },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const catalogDefault = await discoverModelCatalog({
      fetchImpl: mockFetch,
      env: {
        GEMINI_API_KEY: "test-gemini-key",
        OPENROUTER_API_KEY: "test-or-key",
        OPENAI_API_KEY: "test-openai-key",
      },
      localOnly: false,
      allowPaidModels: false,
    });

    const gemini = catalogDefault.models.find((m) => m.id === "google:gemini-2.5-flash");
    const openRouterFree = catalogDefault.models.find(
      (m) => m.modelId === "meta-llama/llama-3.3-70b-instruct:free",
    );
    const paid = catalogDefault.models.find((m) => m.id === "openai:gpt-4o-mini");
    const nonFreeOpenRouter = catalogDefault.models.find((m) => m.modelId === "openai/gpt-4o");

    expect(gemini?.available).toBe(true);
    expect(gemini?.tier).toBe("free-cloud");
    expect(openRouterFree?.available).toBe(true);
    expect(nonFreeOpenRouter).toBeUndefined();
    expect(paid?.available).toBe(false);
    expect(paid?.availabilityStatus).toBe("requires-paid-opt-in");
  });

  it("blocks all cloud models when localOnly privacy mode is enabled", async () => {
    const mockFetch = vi.fn(
      async () => new Response(JSON.stringify({ models: [] }), { status: 200 }),
    ) as unknown as typeof fetch;

    const catalog = await discoverModelCatalog({
      fetchImpl: mockFetch,
      env: {
        GEMINI_API_KEY: "test-gemini-key",
        OPENROUTER_API_KEY: "test-or-key",
        OPENAI_API_KEY: "test-openai-key",
      },
      localOnly: true,
      allowPaidModels: true,
    });

    const candidates = selectPromptIntelligenceCandidates(catalog, {
      localOnly: true,
      allowPaidModels: true,
    });

    expect(candidates).toHaveLength(0);
    const gemini = catalog.models.find((m) => m.provider === "google");
    expect(gemini?.availabilityStatus).toBe("blocked-by-privacy");
  });

  it("recommends deterministic L0 for math and distinguishes unavailable recommendations from available fallbacks", async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/api/tags")) {
        return new Response(
          JSON.stringify({
            models: [{ name: "llama3.2:3b", size: 2 * 1024 * 1024 * 1024 }],
          }),
          { status: 200 },
        );
      }
      return new Response("err", { status: 500 });
    }) as unknown as typeof fetch;

    const catalog = await discoverModelCatalog({
      fetchImpl: mockFetch,
      env: {},
    });

    const mathRec = recommendModelForPrompt({
      prompt: "24 * 15",
      catalog,
      prefs: { localOnly: false, allowPaidModels: false },
    });
    expect(mathRec.provider).toBe("deterministic");
    expect(mathRec.available).toBe(true);

    const codeRec = recommendModelForPrompt({
      prompt: "Debug this TypeScript async function",
      catalog,
      prefs: { localOnly: false, allowPaidModels: false },
    });
    expect(codeRec.recommendedModelName).toContain("llama3.2:3b");
    expect(codeRec.available).toBe(true);
  });
});
