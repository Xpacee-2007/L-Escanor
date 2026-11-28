import type { HardwareSnapshot, ModelDescriptor } from "./l-escanor-model-types";
import { resolveDescriptorPricing, calculateModelRequestCost } from "./l-escanor-pricing";

export type BenchmarkCategory =
  "qa" | "summarization" | "mathematics" | "coding" | "text-analysis" | "reasoning";

export type BenchmarkTestCase = {
  id: string;
  category: BenchmarkCategory;
  label: string;
  prompt: string;
  maxOutputTokens: number;
  scoringMethod: "deterministic-expected" | "rubric-criteria";
  scoringDescription: string;
};

export const BENCHMARK_SUITE_VERSION = "escanor-bench-v1";

export const BENCHMARK_SUITE: BenchmarkTestCase[] = [
  {
    id: "qa-boiling-point",
    category: "qa",
    label: "General Q&A",
    prompt:
      "What is the boiling point of water at standard atmospheric pressure (1 atm) in Celsius? Reply concisely with the number and unit.",
    maxOutputTokens: 120,
    scoringMethod: "deterministic-expected",
    scoringDescription: "Checks for expected value 100 C / 100°C.",
  },
  {
    id: "sum-eclipse-brief",
    category: "summarization",
    label: "Summarization",
    prompt:
      "Summarize the following paragraph in at most 2 concise bullet points:\n\nLocal AI inference keeps prompts on the user's hardware, eliminating cloud API fees and external data transmission. However, models must fit within GPU VRAM limits such as 6 GB to avoid slow CPU RAM offloading. When local capacity is unavailable, free cloud APIs provide an optional fallback if privacy rules allow.",
    maxOutputTokens: 180,
    scoringMethod: "rubric-criteria",
    scoringDescription:
      "Checks max 2 bullet lines, mentions local privacy/no API fee and VRAM/fallback constraint.",
  },
  {
    id: "math-arithmetic",
    category: "mathematics",
    label: "Mathematics",
    prompt: "Compute (18 * 7) + 14 step by step and end with the final numeric answer.",
    maxOutputTokens: 160,
    scoringMethod: "deterministic-expected",
    scoringDescription: "Checks for exact expected numeric answer 140.",
  },
  {
    id: "code-palindrome",
    category: "coding",
    label: "Coding",
    prompt:
      "Write a TypeScript function named isPalindrome(text: string): boolean that ignores case and returns true for 'RaceCar' and false for 'hello'.",
    maxOutputTokens: 220,
    scoringMethod: "rubric-criteria",
    scoringDescription:
      "Checks TypeScript signature isPalindrome, lowercase normalization, and comparison/reversal logic.",
  },
  {
    id: "text-word-count",
    category: "text-analysis",
    label: "Text Analysis",
    prompt:
      "Count the exact number of words in the sentence: 'Solar light illuminates dark paths.' Reply with the numeric count.",
    maxOutputTokens: 100,
    scoringMethod: "deterministic-expected",
    scoringDescription: "Checks for exact expected count 5.",
  },
  {
    id: "reason-syllogism",
    category: "reasoning",
    label: "Reasoning",
    prompt:
      "Premise 1: All A are B. Premise 2: Some B are C. Does it logically follow that all A are C? Answer Yes or No and justify in one brief sentence.",
    maxOutputTokens: 160,
    scoringMethod: "rubric-criteria",
    scoringDescription: "Checks for 'No' and non-fallacious reasoning (overlap/subset ambiguity).",
  },
];

export type BenchmarkItemResult = {
  testId: string;
  category: BenchmarkCategory;
  label: string;
  success: boolean;
  timedOut: boolean;
  errorReason?: string;
  ttftMs: number | null;
  totalTimeMs: number;
  loadTimeEstimateMs: number | null;
  inputTokens: number;
  outputTokens: number;
  tokensPerSecond: number | null;
  totalTokensPerSecond: number | null;
  tokenUsageSource: "measured" | "estimated";
  correctnessScore: number;
  scoringMethod: BenchmarkTestCase["scoringMethod"];
  scoringNotes: string;
  estimatedCostUsd: number | null;
};

export type BenchmarkRunRecord = {
  runId: string;
  suiteVersion: string;
  timestamp: number;
  cancelled: boolean;
  provider: string;
  modelId: string;
  modelDisplayName: string;
  locality: "local" | "cloud";
  pricingClassification: "free-local" | "free-cloud" | "paid" | "unknown";
  contextLength: number;
  parameters: { temperature: number; maxOutputTokensCap: number; timeoutMs: number };
  hardwareFingerprint: {
    cpuCores: number;
    systemRamTotalGb: number;
    gpuName: string | null;
    gpuVramTotalGb: number | null;
  };
  summary: {
    testsRun: number;
    testsPassed: number;
    timeoutsCount: number;
    avgTtftMs: number | null;
    avgTotalTimeMs: number;
    avgTokensPerSecond: number | null;
    avgCorrectnessScore: number;
    totalEstimatedCostUsd: number | null;
  };
  items: BenchmarkItemResult[];
};

const BENCHMARK_STORAGE_KEY = "l-escanor-benchmark-v1";
const MAX_BENCHMARK_RUNS = 80;

/**
 * Evaluates benchmark outputs against deterministic expectations or explicit rubric criteria.
 * Speed is never treated as correctness.
 */
export function scoreBenchmarkOutput(
  testId: string,
  output: string,
): { score: number; notes: string } {
  const trimmed = output.trim();
  if (!trimmed) {
    return { score: 0, notes: "Empty output received." };
  }

  switch (testId) {
    case "qa-boiling-point": {
      const has100 = /\b100(?:\.0+)?\s*(?:°\s*c|degrees?\s*c(?:elsius)?|celsius|c\b)/i.test(
        trimmed,
      );
      if (has100) return { score: 100, notes: "Exact expected value (100 °C) matched." };
      if (/\b100\b/.test(trimmed)) {
        return { score: 75, notes: "Contains 100 without explicit Celsius unit." };
      }
      return { score: 0, notes: "Expected 100 °C not found." };
    }

    case "sum-eclipse-brief": {
      const bullets = trimmed
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => /^[-*•\d.]/.test(l));
      const mentionsLocalPrivacy =
        /\b(local|on[- ]device|privacy|zero|no (?:cloud|api) fee)\b/i.test(trimmed);
      const mentionsVramOrFallback = /\b(vram|6\s*gb|offload|fallback|cloud)\b/i.test(trimmed);
      let score = 0;
      const notes: string[] = [];
      if (bullets.length >= 1 && bullets.length <= 2) {
        score += 40;
        notes.push("≤2 bullets respected");
      } else {
        score += 10;
        notes.push(`bullet format count=${bullets.length}`);
      }
      if (mentionsLocalPrivacy) {
        score += 30;
        notes.push("captures local privacy/fee benefit");
      }
      if (mentionsVramOrFallback) {
        score += 30;
        notes.push("captures VRAM/fallback constraint");
      }
      return { score, notes: notes.join("; ") };
    }

    case "math-arithmetic": {
      const has140 = /\b140\b/.test(trimmed);
      const shows126 = /\b126\b/.test(trimmed);
      if (has140 && shows126)
        return { score: 100, notes: "Intermediate (126) and final answer (140) verified." };
      if (has140) return { score: 90, notes: "Expected numeric result 140 matched." };
      return { score: 0, notes: "Expected result 140 not present." };
    }

    case "code-palindrome": {
      const hasSignature = /\bfunction\s+isPalindrome\b|\bconst\s+isPalindrome\b/.test(trimmed);
      const hasLower = /\.toLowerCase\s*\(/i.test(trimmed);
      const hasLogic = /\.reverse\s*\(|while\s*\(|for\s*\(/.test(trimmed);
      let score = 0;
      if (hasSignature) score += 40;
      if (hasLower) score += 30;
      if (hasLogic) score += 30;
      return {
        score,
        notes: [
          hasSignature ? "signature ok" : "missing isPalindrome name",
          hasLower ? "case folding ok" : "missing lowercase normalization",
          hasLogic ? "comparison logic ok" : "missing reversal/loop logic",
        ].join("; "),
      };
    }

    case "text-word-count": {
      const has5 = /\b(?:5|five)\b/i.test(trimmed);
      return has5
        ? { score: 100, notes: "Exact word count (5) matched." }
        : { score: 0, notes: "Expected word count 5 not matched." };
    }

    case "reason-syllogism": {
      const startsOrContainsNo = /\bno\b/i.test(trimmed);
      const explainsOverlap =
        /\b(does not|cannot|subset|overlap|all b|some b|not necessarily|invalid|middle)\b/i.test(
          trimmed,
        );
      let score = 0;
      if (startsOrContainsNo) score += 60;
      if (explainsOverlap) score += 40;
      if (/\byes\b/i.test(trimmed) && !startsOrContainsNo) score = 0;
      return {
        score,
        notes:
          score >= 80
            ? "Correctly rejects invalid syllogism with logical justification."
            : "Expected 'No' with brief non-sequitur explanation.",
      };
    }

    default:
      return { score: 50, notes: "Unrecognized test ID; manual inspection advised." };
  }
}

export function readBenchmarkRuns(): BenchmarkRunRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(BENCHMARK_STORAGE_KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (item): item is BenchmarkRunRecord =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as BenchmarkRunRecord).runId === "string" &&
        typeof (item as BenchmarkRunRecord).modelId === "string" &&
        typeof (item as BenchmarkRunRecord).summary === "object",
    );
  } catch {
    return [];
  }
}

/**
 * Stores benchmark runs separately from chat usage telemetry (`l-escanor-performance-v1`)
 * so benchmarks never inflate user token or cost totals.
 */
export function recordBenchmarkRun(run: BenchmarkRunRecord): BenchmarkRunRecord | null {
  if (typeof window === "undefined") return null;
  try {
    const next = [...readBenchmarkRuns(), run].slice(-MAX_BENCHMARK_RUNS);
    window.localStorage.setItem(BENCHMARK_STORAGE_KEY, JSON.stringify(next));
    return run;
  } catch {
    return null;
  }
}

export function clearBenchmarkRuns(): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.removeItem(BENCHMARK_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function hardwareMatchesSnapshot(
  a: BenchmarkRunRecord["hardwareFingerprint"],
  b: Pick<HardwareSnapshot, "cpuCores" | "systemRamTotalGb" | "gpuName" | "gpuVramTotalGb">,
): boolean {
  return (
    a.cpuCores === b.cpuCores &&
    Math.abs(a.systemRamTotalGb - b.systemRamTotalGb) <= 1 &&
    a.gpuName === b.gpuName &&
    a.gpuVramTotalGb === b.gpuVramTotalGb
  );
}

export type ModelComparisonRow = {
  id: string;
  modelId: string;
  displayName: string;
  provider: string;
  locality: "local" | "cloud";
  available: boolean;
  contextWindow: number | null;
  capabilities: string[];
  estimatedVramGb: number | null;
  pricingClassification: string;
  costEstimatePer1kTokensLabel: string;
  latestBenchmarkRunId: string | null;
  avgTtftMs: number | null;
  avgTokensPerSecond: number | null;
  avgCorrectnessScore: number | null;
  hardwareComparableToCurrent: boolean | null;
};

export function buildModelComparisonRows(options: {
  models: ModelDescriptor[];
  selectedIds: string[];
  benchmarkRuns: BenchmarkRunRecord[];
  currentHardware: HardwareSnapshot | null;
}): ModelComparisonRow[] {
  const { models, selectedIds, benchmarkRuns, currentHardware } = options;
  const targets =
    selectedIds.length > 0 ? models.filter((m) => selectedIds.includes(m.id)) : models.slice(0, 4);

  return targets.map((model) => {
    const matchingRuns = benchmarkRuns
      .filter((r) => r.modelId === model.modelId || r.modelId === model.id)
      .sort((a, b) => b.timestamp - a.timestamp);
    const latest = matchingRuns[0] ?? null;

    const pricing = resolveDescriptorPricing(model);
    const sampleCost = calculateModelRequestCost({
      pricing,
      inputTokens: 1000,
      outputTokens: 500,
      usageIsActual: false,
    });
    const costLabel =
      pricing.classification === "free-local"
        ? "$0.00 API (local compute)"
        : pricing.classification === "free-cloud"
          ? "$0.00 API (free quota)"
          : sampleCost.totalCostUsd !== null
            ? `~$${sampleCost.totalCostUsd.toFixed(5)} / 1k in + 500 out`
            : "Unknown rate";

    return {
      id: model.id,
      modelId: model.modelId,
      displayName: model.displayName,
      provider: model.provider,
      locality: model.locality,
      available: model.available,
      contextWindow: model.contextWindow,
      capabilities: model.capabilities,
      estimatedVramGb: model.vramEstimateGb ?? null,
      pricingClassification: pricing.classification,
      costEstimatePer1kTokensLabel: costLabel,
      latestBenchmarkRunId: latest?.runId ?? null,
      avgTtftMs: latest?.summary.avgTtftMs ?? null,
      avgTokensPerSecond: latest?.summary.avgTokensPerSecond ?? null,
      avgCorrectnessScore: latest ? latest.summary.avgCorrectnessScore : null,
      hardwareComparableToCurrent:
        latest && currentHardware
          ? hardwareMatchesSnapshot(latest.hardwareFingerprint, currentHardware)
          : null,
    };
  });
}

export function getBenchmarkRoutingStats(): Array<{
  modelId: string;
  avgLatencyMs: number;
  avgTokensPerSec: number;
  avgCorrectnessScore: number;
  sampleCount: number;
}> {
  const runs = readBenchmarkRuns();
  const grouped = new Map<
    string,
    { latencySum: number; tpsSum: number; tpsCount: number; scoreSum: number; count: number }
  >();

  for (const run of runs) {
    if (run.cancelled || run.summary.testsRun === 0) continue;
    const entry = grouped.get(run.modelId) ?? {
      latencySum: 0,
      tpsSum: 0,
      tpsCount: 0,
      scoreSum: 0,
      count: 0,
    };
    entry.latencySum += run.summary.avgTotalTimeMs;
    if (run.summary.avgTokensPerSecond !== null) {
      entry.tpsSum += run.summary.avgTokensPerSecond;
      entry.tpsCount += 1;
    }
    entry.scoreSum += run.summary.avgCorrectnessScore;
    entry.count += 1;
    grouped.set(run.modelId, entry);
  }

  return Array.from(grouped.entries()).map(([modelId, e]) => ({
    modelId,
    avgLatencyMs: Math.round(e.latencySum / e.count),
    avgTokensPerSec: e.tpsCount > 0 ? Number((e.tpsSum / e.tpsCount).toFixed(1)) : 0,
    avgCorrectnessScore: Math.round(e.scoreSum / e.count),
    sampleCount: e.count,
  }));
}
