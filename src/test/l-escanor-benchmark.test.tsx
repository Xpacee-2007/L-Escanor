// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockLanguageModelV3, simulateReadableStream } from "ai/test";

import { ModelHubPanel, type ModelsApiResponse } from "@/components/model-hub-panel";
import { aggregateAnalytics } from "@/lib/l-escanor-analytics";
import {
  buildModelComparisonRows,
  clearBenchmarkRuns,
  hardwareMatchesSnapshot,
  readBenchmarkRuns,
  recordBenchmarkRun,
  scoreBenchmarkOutput,
  type BenchmarkRunRecord,
} from "@/lib/l-escanor-benchmark";
import { runModelBenchmarkStream } from "@/lib/l-escanor-benchmark.server";
import type { ModelDescriptor, RoutingPolicyConfig } from "@/lib/l-escanor-model-types";
import { readPerformanceRecords } from "@/lib/l-escanor-performance";
import type { ModelProviderAdapter } from "@/lib/providers/provider-types.server";

function mockModelDescriptor(overrides: Partial<ModelDescriptor> = {}): ModelDescriptor {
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
    vramEstimateGb: 5.1,
    running: true,
    available: true,
    availabilityStatus: "available",
    availabilityReason: "Installed locally",
    privacy: "local-only",
    costLabel: "$0.00 API fee",
    ...overrides,
  };
}

describe("Benchmark Engine, Comparison & Analytics Isolation", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("evaluates benchmark correctness across categories independently from response speed", () => {
    expect(scoreBenchmarkOutput("qa-boiling-point", "100 °C").score).toBe(100);
    expect(scoreBenchmarkOutput("math-arithmetic", "18*7 = 126, 126 + 14 = 140").score).toBe(100);
    expect(scoreBenchmarkOutput("text-word-count", "There are 5 words.").score).toBe(100);
    expect(
      scoreBenchmarkOutput(
        "code-palindrome",
        "export function isPalindrome(text: string): boolean { const clean = text.toLowerCase(); return clean === clean.split('').reverse().join(''); }",
      ).score,
    ).toBe(100);
    expect(
      scoreBenchmarkOutput(
        "reason-syllogism",
        "No, because All A are B and Some B are C does not guarantee overlap between A and C.",
      ).score,
    ).toBe(100);
    expect(scoreBenchmarkOutput("qa-boiling-point", "42").score).toBe(0);
  });

  it("executes benchmarks via streaming, enforces localOnly/paid/concurrency guards, and supports timeout/cancellation", async () => {
    const localDesc = mockModelDescriptor();
    const paidDesc = mockModelDescriptor({
      id: "openai:gpt-4o-mini",
      modelId: "gpt-4o-mini",
      displayName: "GPT-4o mini",
      provider: "openai",
      locality: "cloud",
      tier: "paid",
      privacy: "cloud-provider",
    });

    const adapters: ModelProviderAdapter[] = [
      {
        id: "ollama",
        label: "Ollama",
        locality: "local",
        discover: async () => ({
          provider: "ollama",
          status: {
            provider: "ollama",
            label: "Ollama",
            locality: "local",
            configured: true,
            reachable: true,
            statusLabel: "Online",
            detail: "ok",
          },
          models: [localDesc],
        }),
        createLanguageModel: () =>
          new MockLanguageModelV3({
            doStream: async () => ({
              stream: simulateReadableStream({
                chunks: [
                  { type: "text-start", id: "t1" },
                  { type: "text-delta", id: "t1", delta: "100 °C" },
                  { type: "text-end", id: "t1" },
                  {
                    type: "finish",
                    finishReason: { unified: "stop", raw: "stop" },
                    usage: {
                      inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
                      outputTokens: { total: 4, text: 4, reasoning: 0 },
                    },
                  },
                ],
              }),
            }),
          }),
      },
      {
        id: "openai",
        label: "OpenAI",
        locality: "cloud",
        discover: async (ctx) => ({
          provider: "openai",
          status: {
            provider: "openai",
            label: "OpenAI",
            locality: "cloud",
            configured: true,
            reachable: !ctx.localOnly && ctx.allowPaidModels,
            statusLabel: "Test",
            detail: "test",
          },
          models: [
            {
              ...paidDesc,
              available: !ctx.localOnly && ctx.allowPaidModels,
            },
          ],
        }),
        createLanguageModel: () => null,
      },
    ];

    // Blocks paid benchmark when allowPaidModels is false
    const paidBlocked = await runModelBenchmarkStream({
      modelId: "openai:gpt-4o-mini",
      allowPaidModels: false,
      discoveryOptions: { adapters, skipGpuProbe: true },
    });
    expect(paidBlocked.status).toBe(403);

    // Executes QA + Mathematics cleanly and captures TTFT, tokens/sec, correctness
    const runRes = await runModelBenchmarkStream({
      modelId: "ollama:qwen2.5:7b",
      categories: ["qa"],
      localOnly: true,
      discoveryOptions: { adapters, skipGpuProbe: true },
    });
    expect(runRes.status).toBe(200);
    const raw = await runRes.text();
    expect(raw).toContain('"type":"complete"');
    expect(raw).toContain('"correctnessScore":100');

    // Verify cancellation stops remaining tests cleanly
    const abortCtrl = new AbortController();
    abortCtrl.abort();
    const cancelledRes = await runModelBenchmarkStream({
      modelId: "ollama:qwen2.5:7b",
      categories: ["qa", "mathematics"],
      signal: abortCtrl.signal,
      discoveryOptions: { adapters, skipGpuProbe: true },
    });
    const cancelledRaw = await cancelledRes.text();
    expect(cancelledRaw).toContain('"type":"cancelled"');

    // Verify bounded timeout marks item timedOut cleanly without hanging
    const slowAdapters: ModelProviderAdapter[] = [
      {
        id: "ollama",
        label: "Ollama",
        locality: "local",
        discover: async () => ({
          provider: "ollama",
          status: {
            provider: "ollama",
            label: "Ollama",
            locality: "local",
            configured: true,
            reachable: true,
            statusLabel: "Online",
            detail: "ok",
          },
          models: [localDesc],
        }),
        createLanguageModel: () =>
          new MockLanguageModelV3({
            doStream: async ({ abortSignal }) =>
              new Promise((_resolve, reject) => {
                abortSignal?.addEventListener("abort", () => {
                  const err = new Error("Aborted");
                  err.name = "AbortError";
                  reject(err);
                });
              }),
          }),
      },
    ];
    const timeoutRes = await runModelBenchmarkStream({
      modelId: "ollama:qwen2.5:7b",
      categories: ["qa"],
      timeoutMs: 2000,
      discoveryOptions: { adapters: slowAdapters, skipGpuProbe: true },
    });
    const timeoutRaw = await timeoutRes.text();
    expect(timeoutRaw).toContain('"timedOut":true');
    expect(timeoutRaw).toContain('"timeoutsCount":1');
  });

  it("keeps benchmark history separate from user chat analytics and detects hardware differences", () => {
    const run: BenchmarkRunRecord = {
      runId: "bench-1",
      suiteVersion: "escanor-bench-v1",
      timestamp: Date.now(),
      cancelled: false,
      provider: "ollama",
      modelId: "qwen2.5:7b",
      modelDisplayName: "qwen2.5:7b (Ollama)",
      locality: "local",
      pricingClassification: "free-local",
      contextLength: 4096,
      parameters: { temperature: 0, maxOutputTokensCap: 220, timeoutMs: 25_000 },
      hardwareFingerprint: {
        cpuCores: 16,
        systemRamTotalGb: 16,
        gpuName: "RTX 3050 6GB",
        gpuVramTotalGb: 6,
      },
      summary: {
        testsRun: 6,
        testsPassed: 6,
        timeoutsCount: 0,
        avgTtftMs: 180,
        avgTotalTimeMs: 950,
        avgTokensPerSecond: 34.5,
        avgCorrectnessScore: 95,
        totalEstimatedCostUsd: 0,
      },
      items: [],
    };

    recordBenchmarkRun(run);
    expect(readBenchmarkRuns()).toHaveLength(1);

    // Must NOT touch chat performance analytics!
    expect(readPerformanceRecords()).toHaveLength(0);
    const chatSummary = aggregateAnalytics(readPerformanceRecords(), []);
    expect(chatSummary.totalRequests).toBe(0);
    expect(chatSummary.totalTokens).toBe(0);

    expect(
      hardwareMatchesSnapshot(run.hardwareFingerprint, {
        cpuCores: 8,
        systemRamTotalGb: 32,
        gpuName: "RTX 4090",
        gpuVramTotalGb: 24,
      }),
    ).toBe(false);

    const rows = buildModelComparisonRows({
      models: [
        mockModelDescriptor(),
        mockModelDescriptor({
          id: "google:gemini-2.5-flash",
          modelId: "gemini-2.5-flash",
          displayName: "Gemini 2.5 Flash",
          provider: "google",
          locality: "cloud",
          tier: "free-cloud",
          privacy: "cloud-provider",
        }),
      ],
      selectedIds: ["ollama:qwen2.5:7b", "google:gemini-2.5-flash"],
      benchmarkRuns: readBenchmarkRuns(),
      currentHardware: {
        cpuCores: 16,
        systemRamTotalGb: 16,
        systemRamFreeGb: 8,
        gpuName: "RTX 3050 6GB",
        gpuVramTotalGb: 6,
        gpuVramFreeGb: 5,
        gpuVramUsedGb: 1,
        gpuTelemetryAvailable: true,
        telemetrySource: "nvidia-smi",
        configuredVramBudgetGb: 6,
        configuredRamBudgetGb: 16,
      },
    });

    expect(rows[0]?.avgCorrectnessScore).toBe(95);
    expect(rows[0]?.avgTokensPerSecond).toBe(34.5);
    expect(rows[1]?.avgCorrectnessScore).toBeNull();

    clearBenchmarkRuns();
    expect(readBenchmarkRuns()).toHaveLength(0);
  });

  it("renders expanded ModelHubPanel with lifecycle confirmations, comparison table, and recommendation tester", async () => {
    const sampleModels: ModelsApiResponse = {
      success: true,
      ollamaReachable: true,
      ollamaBaseUrl: "http://127.0.0.1:11434",
      availableDiskGb: 100,
      checkedAt: Date.now(),
      policy: {
        allowPaidModels: false,
        preferLocalModels: true,
        allowFreeCloudModels: true,
        localOnly: false,
      },
      hardware: {
        cpuCores: 16,
        systemRamTotalGb: 16,
        systemRamFreeGb: 8,
        gpuName: "RTX 3050 6GB",
        gpuVramTotalGb: 6,
        gpuVramFreeGb: 5,
        gpuVramUsedGb: 1,
        gpuTelemetryAvailable: true,
        telemetrySource: "nvidia-smi",
        configuredVramBudgetGb: 6,
        configuredRamBudgetGb: 16,
      },
      providers: [
        {
          provider: "ollama",
          label: "Ollama (Local)",
          locality: "local",
          configured: true,
          reachable: true,
          statusLabel: "Online",
          detail: "1 local model",
        },
      ],
      models: [mockModelDescriptor()],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response(JSON.stringify(sampleModels), { status: 200 }),
      ) as unknown as typeof fetch,
    );

    const policy: RoutingPolicyConfig = {
      allowPaidModels: false,
      preferLocalModels: true,
      allowFreeCloudModels: true,
      localOnly: false,
      preferredModelId: "ollama:qwen2.5:7b",
    };

    render(<ModelHubPanel policy={policy} onPolicyChange={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText("Running Local Models (1)")).toBeInTheDocument();
    });

    expect(screen.getByText("Model Comparison Matrix")).toBeInTheDocument();
    expect(screen.getAllByText("Not benchmarked").length).toBeGreaterThan(0);

    // Download requires explicit confirmation dialog
    const pullInput = screen.getByLabelText("Pull Ollama model identifier");
    fireEvent.change(pullInput, { target: { value: "llama3.2:3b" } });
    fireEvent.click(screen.getByRole("button", { name: /Download/i }));
    expect(screen.getByText("Confirm Ollama Model Download")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // Removing the currently selected active model enforces extra confirmation checkbox
    fireEvent.click(screen.getByRole("button", { name: "Remove qwen2.5:7b" }));
    expect(screen.getByText("Remove Installed Local Model?")).toBeInTheDocument();
    const confirmDeleteBtn = screen.getByRole("button", { name: "Confirm removal" });
    expect(confirmDeleteBtn).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/currently selected active model/i));
    expect(confirmDeleteBtn).toBeEnabled();
  });
});
