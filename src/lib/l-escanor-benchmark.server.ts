import { streamText } from "ai";

import {
  BENCHMARK_SUITE,
  BENCHMARK_SUITE_VERSION,
  scoreBenchmarkOutput,
  type BenchmarkCategory,
  type BenchmarkItemResult,
  type BenchmarkRunRecord,
} from "./l-escanor-benchmark";
import {
  discoverModelCatalog,
  instantiateLanguageModel,
  type CatalogDiscoveryOptions,
} from "./l-escanor-model-catalog.server";
import { resolveRoutingPolicy } from "./l-escanor-orchestrator.server";
import { calculateModelRequestCost, resolveDescriptorPricing } from "./l-escanor-pricing";
import { beginActiveInference } from "./l-escanor-runtime-state.server";
import { accountTokenUsage, type ProviderReportedUsage } from "./l-escanor-token-accounting";

let activeBenchmarkRunId: string | null = null;

export function isBenchmarkRunning(): boolean {
  return activeBenchmarkRunId !== null;
}

export async function runModelBenchmarkStream(options: {
  modelId: string;
  categories?: BenchmarkCategory[] | undefined;
  localOnly?: boolean;
  allowPaidModels?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  discoveryOptions?: CatalogDiscoveryOptions;
}): Promise<Response> {
  if (activeBenchmarkRunId !== null) {
    return Response.json(
      {
        success: false,
        reason: "A benchmark run is already in progress. Wait for completion or cancel it first.",
      },
      { status: 409 },
    );
  }

  const policy = resolveRoutingPolicy({
    localOnly: options.localOnly === true,
    allowPaidModels: options.allowPaidModels === true,
    preferredModelId: options.modelId,
  });

  const catalog = await discoverModelCatalog({
    ...options.discoveryOptions,
    localOnly: policy.localOnly,
    allowPaidModels: policy.allowPaidModels,
  });

  const target = catalog.models.find(
    (m) => m.id === options.modelId || m.modelId === options.modelId,
  );

  if (!target) {
    return Response.json(
      { success: false, reason: `Model "${options.modelId}" was not found in the registry.` },
      { status: 404 },
    );
  }

  if (policy.localOnly && target.locality !== "local") {
    return Response.json(
      {
        success: false,
        reason: `Local-only privacy mode blocks benchmarking cloud model ${target.displayName}.`,
      },
      { status: 403 },
    );
  }

  if ((target.tier === "paid" || target.tier === "unknown") && !policy.allowPaidModels) {
    return Response.json(
      {
        success: false,
        reason: `Paid model ${target.displayName} cannot be benchmarked unless explicit paid opt-in is enabled.`,
      },
      { status: 403 },
    );
  }

  if (!target.available) {
    return Response.json(
      {
        success: false,
        reason: `${target.displayName} is unavailable: ${target.availabilityReason}`,
      },
      { status: 503 },
    );
  }

  const contextLength = Math.min(target.contextWindow ?? 4096, 4096);
  const timeoutMs = Math.max(2000, Math.min(60_000, options.timeoutMs ?? 25_000));
  const temperature = 0;

  const selectedTests =
    options.categories && options.categories.length > 0
      ? BENCHMARK_SUITE.filter((t) => options.categories!.includes(t.category))
      : BENCHMARK_SUITE;

  if (selectedTests.length === 0) {
    return Response.json(
      { success: false, reason: "No matching benchmark categories were selected." },
      { status: 400 },
    );
  }

  const runId = crypto.randomUUID();
  activeBenchmarkRunId = runId;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const releaseInference = beginActiveInference();
      const send = (payload: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      };

      const itemResults: BenchmarkItemResult[] = [];
      let cancelled = false;
      const pricing = resolveDescriptorPricing(target);

      try {
        send({
          type: "start",
          runId,
          modelId: target.id,
          totalTests: selectedTests.length,
          hardwareFingerprint: {
            cpuCores: catalog.hardware.cpuCores,
            systemRamTotalGb: catalog.hardware.systemRamTotalGb,
            gpuName: catalog.hardware.gpuName,
            gpuVramTotalGb: catalog.hardware.gpuVramTotalGb,
          },
        });

        for (let idx = 0; idx < selectedTests.length; idx++) {
          const testCase = selectedTests[idx]!;
          if (options.signal?.aborted) {
            cancelled = true;
            break;
          }

          send({
            type: "running",
            index: idx + 1,
            total: selectedTests.length,
            testId: testCase.id,
            label: testCase.label,
          });

          const lm = instantiateLanguageModel(target, options.discoveryOptions, {
            temperature,
            numCtx: contextLength,
          });

          if (!lm) {
            itemResults.push({
              testId: testCase.id,
              category: testCase.category,
              label: testCase.label,
              success: false,
              timedOut: false,
              errorReason: "Could not initialize language model instance.",
              ttftMs: null,
              totalTimeMs: 0,
              loadTimeEstimateMs: null,
              inputTokens: 0,
              outputTokens: 0,
              tokensPerSecond: null,
              totalTokensPerSecond: null,
              tokenUsageSource: "estimated",
              correctnessScore: 0,
              scoringMethod: testCase.scoringMethod,
              scoringNotes: "Execution skipped due to initialization error.",
              estimatedCostUsd: null,
            });
            continue;
          }

          const testStartedAt = performance.now();
          let firstTokenAt: number | null = null;
          let outputText = "";
          let timedOut = false;
          let errorReason: string | undefined;
          let providerUsage: ProviderReportedUsage | undefined;

          const itemAbort = new AbortController();
          const onParentAbort = () => itemAbort.abort();
          options.signal?.addEventListener("abort", onParentAbort, { once: true });
          const timer = setTimeout(() => {
            timedOut = true;
            itemAbort.abort();
          }, timeoutMs);

          try {
            const result = streamText({
              model: lm,
              prompt: testCase.prompt,
              temperature,
              maxOutputTokens: testCase.maxOutputTokens,
              abortSignal: itemAbort.signal,
            });

            for await (const delta of result.textStream) {
              if (firstTokenAt === null) {
                firstTokenAt = performance.now();
              }
              outputText += delta;
            }

            providerUsage = await result.totalUsage;
          } catch (err) {
            if (options.signal?.aborted && !timedOut) {
              cancelled = true;
            } else if (timedOut || (err instanceof Error && err.name === "AbortError")) {
              timedOut = true;
              errorReason = `Benchmark test timed out after ${timeoutMs} ms.`;
            } else {
              errorReason = err instanceof Error ? err.message : "Benchmark execution failed.";
            }
          } finally {
            clearTimeout(timer);
            options.signal?.removeEventListener("abort", onParentAbort);
          }

          if (cancelled) {
            break;
          }

          const totalTimeMs = Math.max(1, Math.round(performance.now() - testStartedAt));
          const ttftMs =
            firstTokenAt !== null ? Math.max(1, Math.round(firstTokenAt - testStartedAt)) : null;

          const accounting = accountTokenUsage({
            provider: target.provider,
            modelId: target.modelId,
            taskCategory: testCase.category,
            routingLevel: target.locality === "local" ? "L1" : "L2",
            providerUsage,
            promptText: testCase.prompt,
            responseText: outputText,
          });

          const generationSec =
            ttftMs !== null && totalTimeMs > ttftMs
              ? (totalTimeMs - ttftMs) / 1000
              : totalTimeMs / 1000;
          const totalSec = totalTimeMs / 1000;

          const tokensPerSecond =
            !errorReason && accounting.outputTokens > 0 && generationSec > 0
              ? Number((accounting.outputTokens / generationSec).toFixed(1))
              : null;
          const totalTokensPerSecond =
            !errorReason && accounting.totalTokens > 0 && totalSec > 0
              ? Number((accounting.totalTokens / totalSec).toFixed(1))
              : null;

          const cost = calculateModelRequestCost({
            pricing,
            inputTokens: accounting.inputTokens,
            outputTokens: accounting.outputTokens,
            cachedInputTokens: accounting.cachedInputTokens,
            usageIsActual: accounting.isActual,
          });

          const scored = errorReason
            ? { score: 0, notes: errorReason }
            : scoreBenchmarkOutput(testCase.id, outputText);

          const itemResult: BenchmarkItemResult = {
            testId: testCase.id,
            category: testCase.category,
            label: testCase.label,
            success: !errorReason && !timedOut,
            timedOut,
            ...(errorReason ? { errorReason } : {}),
            ttftMs,
            totalTimeMs,
            loadTimeEstimateMs:
              idx === 0 && target.locality === "local" && !target.running && ttftMs !== null
                ? ttftMs
                : null,
            inputTokens: accounting.inputTokens,
            outputTokens: accounting.outputTokens,
            tokensPerSecond,
            totalTokensPerSecond,
            tokenUsageSource: accounting.isActual ? "measured" : "estimated",
            correctnessScore: scored.score,
            scoringMethod: testCase.scoringMethod,
            scoringNotes: scored.notes,
            estimatedCostUsd: cost.totalCostUsd,
          };

          itemResults.push(itemResult);
          send({ type: "item", item: itemResult });
        }

        const passed = itemResults.filter((i) => i.success).length;
        const timeouts = itemResults.filter((i) => i.timedOut).length;
        const validTtfts = itemResults.map((i) => i.ttftMs).filter((v): v is number => v !== null);
        const validTps = itemResults
          .map((i) => i.tokensPerSecond)
          .filter((v): v is number => v !== null);
        const costs = itemResults
          .map((i) => i.estimatedCostUsd)
          .filter((v): v is number => v !== null);

        const runRecord: BenchmarkRunRecord = {
          runId,
          suiteVersion: BENCHMARK_SUITE_VERSION,
          timestamp: Date.now(),
          cancelled,
          provider: target.provider,
          modelId: target.modelId,
          modelDisplayName: target.displayName,
          locality: target.locality,
          pricingClassification: pricing.classification,
          contextLength,
          parameters: {
            temperature,
            maxOutputTokensCap: 220,
            timeoutMs,
          },
          hardwareFingerprint: {
            cpuCores: catalog.hardware.cpuCores,
            systemRamTotalGb: catalog.hardware.systemRamTotalGb,
            gpuName: catalog.hardware.gpuName,
            gpuVramTotalGb: catalog.hardware.gpuVramTotalGb,
          },
          summary: {
            testsRun: itemResults.length,
            testsPassed: passed,
            timeoutsCount: timeouts,
            avgTtftMs:
              validTtfts.length > 0
                ? Math.round(validTtfts.reduce((a, b) => a + b, 0) / validTtfts.length)
                : null,
            avgTotalTimeMs:
              itemResults.length > 0
                ? Math.round(
                    itemResults.reduce((s, r) => s + r.totalTimeMs, 0) / itemResults.length,
                  )
                : 0,
            avgTokensPerSecond:
              validTps.length > 0
                ? Number((validTps.reduce((a, b) => a + b, 0) / validTps.length).toFixed(1))
                : null,
            avgCorrectnessScore:
              itemResults.length > 0
                ? Math.round(
                    itemResults.reduce((s, r) => s + r.correctnessScore, 0) / itemResults.length,
                  )
                : 0,
            totalEstimatedCostUsd:
              costs.length === itemResults.length && itemResults.length > 0
                ? Number(costs.reduce((a, b) => a + b, 0).toFixed(8))
                : null,
          },
          items: itemResults,
        };

        send({
          type: cancelled ? "cancelled" : "complete",
          run: runRecord,
        });
        controller.close();
      } finally {
        activeBenchmarkRunId = null;
        releaseInference();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
