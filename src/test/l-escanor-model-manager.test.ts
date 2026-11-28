import { describe, expect, it, vi } from "vitest";

import {
  inspectOllamaModel,
  isValidOllamaModelName,
  loadOllamaModel,
  pullOllamaModelResponse,
  removeOllamaModel,
  unloadOllamaModel,
} from "@/lib/l-escanor-model-manager.server";
import {
  recommendModelForPrompt,
  type DiscoveredModelCatalog,
} from "@/lib/l-escanor-model-catalog.server";
import type { ModelDescriptor } from "@/lib/l-escanor-model-types";
import { handleModelsManageRequest } from "@/routes/api/models-manage";
import { handleRecommendModelRequest } from "@/routes/api/models-recommend";

function makeModel(overrides: Partial<ModelDescriptor>): ModelDescriptor {
  return {
    id: "ollama:qwen2.5:7b",
    modelId: "qwen2.5:7b",
    displayName: "qwen2.5:7b (Ollama)",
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
    availabilityReason: "Installed",
    privacy: "local-only",
    costLabel: "$0.00 API fee",
    ...overrides,
  };
}

describe("Local Model Manager & Recommendations", () => {
  it("validates Ollama model identifiers safely without allowing injection or traversal", () => {
    expect(isValidOllamaModelName("qwen2.5:7b")).toBe(true);
    expect(isValidOllamaModelName("ollama:qwen2.5vl:3b")).toBe(true);
    expect(isValidOllamaModelName("hf.co/org/model-gguf:q4")).toBe(true);
    expect(isValidOllamaModelName("")).toBe(false);
    expect(isValidOllamaModelName("qwen; rm -rf /")).toBe(false);
    expect(isValidOllamaModelName("../etc/passwd")).toBe(false);
  });

  it("inspects Ollama model metadata via /api/show cleanly", async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith("/api/show")) {
        return new Response(
          JSON.stringify({
            details: {
              family: "qwen2",
              families: ["qwen2"],
              parameter_size: "7.6B",
              quantization_level: "Q4_K_M",
              format: "gguf",
            },
            model_info: { "qwen2.context_length": 32768 },
            capabilities: ["completion", "tools"],
            template: "{{ .Prompt }}",
          }),
          { status: 200 },
        );
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const result = await inspectOllamaModel({
      modelId: "qwen2.5:7b",
      fetchImpl: mockFetch,
      env: {},
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.info.family).toBe("qwen2");
      expect(result.info.parameterSize).toBe("7.6B");
      expect(result.info.quantizationLevel).toBe("Q4_K_M");
      expect(result.info.contextLength).toBe(32768);
      expect(result.info.capabilities).toContain("tools");
    }
  });

  it("checks resources before loading Ollama models and unloads cleanly", async () => {
    const hugeOllamaFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target.endsWith("/api/tags")) {
        return new Response(
          JSON.stringify({
            models: [{ name: "llama3.3:70b", size: 42 * 1024 ** 3 }],
          }),
          { status: 200 },
        );
      }
      if (target.endsWith("/api/ps")) {
        return new Response(JSON.stringify({ models: [] }), { status: 200 });
      }
      if (target.endsWith("/api/generate")) {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as { keep_alive?: unknown };
        return new Response(JSON.stringify({ done: true, keep_alive: parsed.keep_alive }), {
          status: 200,
        });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;

    const blockedLoad = await loadOllamaModel({
      modelId: "llama3.3:70b",
      contextLength: 8192,
      forceOnLowMemory: false,
      discoveryOptions: { fetchImpl: hugeOllamaFetch, env: {}, skipGpuProbe: true },
    });
    expect(blockedLoad.ok).toBe(false);
    if (!blockedLoad.ok) {
      expect(blockedLoad.status).toBe(409);
      expect(blockedLoad.reason).toContain("Insufficient");
    }

    const forcedLoad = await loadOllamaModel({
      modelId: "llama3.3:70b",
      forceOnLowMemory: true,
      discoveryOptions: { fetchImpl: hugeOllamaFetch, env: {}, skipGpuProbe: true },
    });
    expect(forcedLoad.ok).toBe(true);
    if (forcedLoad.ok) {
      expect(forcedLoad.warning).toBeTruthy();
    }

    const unload = await unloadOllamaModel({
      modelId: "llama3.3:70b",
      fetchImpl: hugeOllamaFetch,
      env: {},
    });
    expect(unload.ok).toBe(true);
  });

  it("enforces explicit confirmation for downloads and removal, and handles cancellation", async () => {
    const unconfirmedPull = await pullOllamaModelResponse({
      modelId: "llama3.2:3b",
      confirmed: false,
      env: {},
    });
    expect(unconfirmedPull.status).toBe(400);

    const mockPullFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.signal?.aborted) {
        const err = new Error("Aborted");
        err.name = "AbortError";
        throw err;
      }
      const stream = new ReadableStream({
        start(controller) {
          const enc = new TextEncoder();
          controller.enqueue(
            enc.encode(JSON.stringify({ status: "downloading", completed: 50, total: 100 }) + "\n"),
          );
          controller.enqueue(enc.encode(JSON.stringify({ status: "success" }) + "\n"));
          controller.close();
        },
      });
      return new Response(stream, { status: 200 });
    }) as unknown as typeof fetch;

    const confirmedPull = await pullOllamaModelResponse({
      modelId: "llama3.2:3b",
      confirmed: true,
      fetchImpl: mockPullFetch,
      env: {},
    });
    expect(confirmedPull.status).toBe(200);
    const sseText = await confirmedPull.text();
    expect(sseText).toContain('"percent":50');
    expect(sseText).toContain('"type":"done"');

    // Cancellation mid-stream emits cancelled event
    const abortCtrl = new AbortController();
    abortCtrl.abort();
    const cancelledPull = await pullOllamaModelResponse({
      modelId: "llama3.2:3b",
      confirmed: true,
      signal: abortCtrl.signal,
      fetchImpl: mockPullFetch,
      env: {},
    });
    expect(await cancelledPull.text()).toContain('"type":"cancelled"');

    // Removal requires explicit confirmation & extra confirmation if currently selected
    const unconfirmedDelete = await removeOllamaModel({
      modelId: "qwen2.5:7b",
      confirmed: false,
      env: {},
    });
    expect(unconfirmedDelete.ok).toBe(false);

    const activeDeleteBlocked = await removeOllamaModel({
      modelId: "qwen2.5:7b",
      confirmed: true,
      isCurrentlySelected: true,
      confirmedSelectedRemoval: false,
      env: {},
    });
    expect(activeDeleteBlocked.ok).toBe(false);
    if (!activeDeleteBlocked.ok) {
      expect(activeDeleteBlocked.status).toBe(409);
    }

    const deleteFetch = vi.fn(
      async () => new Response("", { status: 200 }),
    ) as unknown as typeof fetch;
    const confirmedActiveDelete = await removeOllamaModel({
      modelId: "qwen2.5:7b",
      confirmed: true,
      isCurrentlySelected: true,
      confirmedSelectedRemoval: true,
      fetchImpl: deleteFetch,
      env: {},
    });
    expect(confirmedActiveDelete.ok).toBe(true);
  });

  it("handles POST /api/models-manage and recommends suitable models by task, hardware, and benchmark history", async () => {
    const badMethod = await handleModelsManageRequest(
      new Request("http://localhost/api/models-manage", { method: "GET" }),
    );
    expect(badMethod.status).toBe(405);

    const smallFastAccurate = makeModel({
      id: "ollama:qwen2.5:3b",
      modelId: "qwen2.5:3b",
      displayName: "qwen2.5:3b",
      sizeBytes: 2.1 * 1024 ** 3,
      vramEstimateGb: 2.7,
    });
    const inaccurateModel = makeModel({
      id: "ollama:weak-model:7b",
      modelId: "weak-model:7b",
      displayName: "weak-model:7b",
      sizeBytes: 2.1 * 1024 ** 3,
      vramEstimateGb: 2.7,
    });

    const catalog: DiscoveredModelCatalog = {
      models: [inaccurateModel, smallFastAccurate],
      providers: [],
      hardware: {
        cpuCores: 16,
        systemRamTotalGb: 16,
        systemRamFreeGb: 7,
        gpuName: "RTX 3050 6GB",
        gpuVramTotalGb: 6,
        gpuVramFreeGb: 5.5,
        gpuVramUsedGb: 0.5,
        gpuUtilizationPercent: 90,
        gpuTelemetryAvailable: true,
        telemetrySource: "nvidia-smi + node:os",
        configuredVramBudgetGb: 6,
        configuredRamBudgetGb: 16,
      },
      ollamaReachable: true,
      ollamaBaseUrl: "http://127.0.0.1:11434",
      checkedAt: Date.now(),
    };

    const rec = recommendModelForPrompt({
      prompt: "Debug this TypeScript parser function",
      catalog,
      prefs: { localOnly: true, allowPaidModels: false },
      historicalStats: [
        { modelId: "qwen2.5:3b", avgLatencyMs: 650, sampleCount: 3, avgCorrectnessScore: 92 },
        { modelId: "weak-model:7b", avgLatencyMs: 500, sampleCount: 3, avgCorrectnessScore: 30 },
      ],
    });
    expect(rec.recommendedModelId).toBe("ollama:qwen2.5:3b");

    const recEndpointRes = await handleRecommendModelRequest(
      new Request("http://localhost/api/models-recommend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: "25 * 4",
          localOnly: true,
          allowPaidModels: false,
        }),
      }),
      {
        fetchImpl: vi.fn(
          async () => new Response("err", { status: 503 }),
        ) as unknown as typeof fetch,
        env: {},
        skipGpuProbe: true,
      },
    );
    expect(recEndpointRes.status).toBe(200);
    const recPayload = (await recEndpointRes.json()) as {
      success: boolean;
      recommendation: { provider: string };
    };
    expect(recPayload.recommendation.provider).toBe("deterministic");
  });
});
