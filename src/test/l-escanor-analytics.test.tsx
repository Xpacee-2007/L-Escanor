// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AnalyticsDashboard } from "@/components/analytics-dashboard";
import { LEscanorChat } from "@/components/l-escanor-chat";
import {
  aggregateAnalytics,
  clearAllAnalytics,
  exportAnalyticsToCsv,
  exportAnalyticsToJson,
  filterByDateRange,
  readOptimizationComparisons,
  recordOptimizationComparison,
} from "@/lib/l-escanor-analytics";
import {
  readPerformanceRecords,
  recordPerformance,
  type PerformanceRecord,
} from "@/lib/l-escanor-performance";
import { optimizePrompt } from "@/lib/l-escanor-prompt-optimizer";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: { children: React.ReactNode; to?: string }) => (
    <a href={props.to ?? "#"}>{children}</a>
  ),
  useNavigate: () => vi.fn(),
}));

describe("Analytics Storage, Aggregation, Filtering & Exports", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
    if (typeof window.ResizeObserver === "undefined") {
      vi.stubGlobal(
        "ResizeObserver",
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
    }
  });

  afterEach(() => {
    cleanup();
  });

  it("handles corrupted storage safely and preserves valid telemetry across reloads", () => {
    window.localStorage.setItem("l-escanor-performance-v1", "{bad json");
    expect(readPerformanceRecords()).toEqual([]);

    recordPerformance({
      requestId: "r-local",
      level: "L1",
      path: "qwen2.5:7b (Ollama)",
      provider: "ollama",
      modelId: "qwen2.5:7b",
      locality: "local",
      pricingTier: "free-local",
      pricingClassification: "free-local",
      costStatus: "free-local",
      estimatedCostUsd: 0,
      latencyMs: 320,
      tokensAvoided: 0,
      measuredInputTokens: 120,
      measuredOutputTokens: 80,
      measuredTotalTokens: 200,
      tokenUsageSource: "measured",
      tokenMeasurementMethod: "provider-actual",
      task: "coding",
      complexity: "medium",
      routeReason: "Local Ollama execution",
    });

    const loaded = readPerformanceRecords();
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.costStatus).toBe("free-local");
    expect(loaded[0]?.measuredTotalTokens).toBe(200);
  });

  it("aggregates tokens, actual vs estimated, unknown costs, and filters by date range", () => {
    const now = new Date("2026-11-28T12:00:00Z").getTime();
    const older = new Date("2026-11-10T12:00:00Z").getTime();

    const records: PerformanceRecord[] = [
      {
        id: "1",
        timestamp: now,
        level: "L1",
        route: "qwen2.5:7b (Ollama)",
        provider: "ollama",
        modelId: "qwen2.5:7b",
        locality: "local",
        pricingTier: "free-local",
        pricingClassification: "free-local",
        costStatus: "free-local",
        estimatedCostUsd: 0,
        task: "coding",
        complexity: "medium",
        routingConfidence: 0.8,
        routeReason: "Local",
        latencyMs: 200,
        estimatedInputTokens: 50,
        estimatedTokensAvoided: 0,
        measuredInputTokens: 60,
        measuredOutputTokens: 40,
        measuredTotalTokens: 100,
        tokenUsageSource: "measured",
      },
      {
        id: "2",
        timestamp: older,
        level: "L5",
        route: "GPT-4o mini",
        provider: "openai",
        modelId: "gpt-4o-mini",
        locality: "cloud",
        pricingTier: "paid",
        pricingClassification: "paid",
        costStatus: "unknown",
        estimatedCostUsd: null,
        task: "reasoning",
        complexity: "high",
        routingConfidence: 0.8,
        routeReason: "Manual paid",
        latencyMs: 600,
        estimatedInputTokens: 150,
        estimatedTokensAvoided: 0,
        tokenUsageSource: "estimated",
        fallbackAttempts: [{ modelId: "ollama:qwen", provider: "ollama", reason: "offline" }],
      },
    ];

    const comp = optimizePrompt("Please help me summarize this code.", "balanced");
    recordOptimizationComparison(comp);
    const comparisons = readOptimizationComparisons();

    const allSummary = aggregateAnalytics(records, comparisons);
    expect(allSummary.totalRequests).toBe(2);
    expect(allSummary.actualMeasurementCount).toBe(1);
    expect(allSummary.estimatedMeasurementCount).toBe(1);
    expect(allSummary.unknownCostRequests).toBe(1);
    expect(allSummary.totalKnownCostUsd).toBe(0);
    expect(allSummary.localRequests).toBe(1);
    expect(allSummary.cloudRequests).toBe(1);
    expect(allSummary.fallbackCount).toBe(1);

    const last7Days = filterByDateRange(records, { preset: "7d" }, now);
    expect(last7Days).toHaveLength(1);
    expect(last7Days[0]?.id).toBe("1");

    const customRange = filterByDateRange(
      records,
      { preset: "custom", startDate: "2026-11-01", endDate: "2026-11-15" },
      now,
    );
    expect(customRange).toHaveLength(1);
    expect(customRange[0]?.id).toBe("2");
  });

  it("exports valid sanitized CSV and JSON without credentials and handles empty datasets", () => {
    expect(exportAnalyticsToCsv([])).toContain("timestamp_iso,request_id,provider");
    const emptyJson = JSON.parse(exportAnalyticsToJson([], [])) as {
      containsCredentials: boolean;
      requests: unknown[];
    };
    expect(emptyJson.containsCredentials).toBe(false);
    expect(emptyJson.requests).toHaveLength(0);

    recordPerformance({
      level: "L2",
      path: "Gemini 2.5 Flash",
      provider: "google",
      modelId: "gemini-2.5-flash",
      locality: "cloud",
      pricingTier: "free-cloud",
      pricingClassification: "free-cloud",
      costStatus: "free-within-quota",
      estimatedCostUsd: 0,
      latencyMs: 410,
      tokensAvoided: 0,
      measuredInputTokens: 80,
      measuredOutputTokens: 30,
      measuredTotalTokens: 110,
      tokenUsageSource: "measured",
      routeReason: "=FORMULA_INJECTION_ATTEMPT",
    });

    const csv = exportAnalyticsToCsv(readPerformanceRecords());
    expect(csv).toContain("'=FORMULA_INJECTION_ATTEMPT");
    expect(csv).toContain("gemini-2.5-flash");

    const json = exportAnalyticsToJson(readPerformanceRecords(), []);
    expect(json).toContain('"schemaVersion": "escanor-analytics-export-v1"');
    expect(json).not.toContain("GEMINI_API_KEY");
  });

  it("renders AnalyticsDashboard with unknown-cost notice, exports, filters, and confirmed deletion", () => {
    recordPerformance({
      level: "L5",
      path: "GPT-4o mini",
      provider: "openai",
      modelId: "gpt-4o-mini",
      locality: "cloud",
      pricingTier: "paid",
      pricingClassification: "paid",
      costStatus: "unknown",
      estimatedCostUsd: null,
      latencyMs: 500,
      tokensAvoided: 0,
      estimatedInputTokens: 100,
      tokenUsageSource: "estimated",
      routeReason: "Paid model without verified billing rate",
    });

    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: vi.fn(() => "blob:test"),
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(<AnalyticsDashboard />);

    expect(
      screen.getByText(/Unknown pricing is never treated as free|unknown pricing/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Cost Unknown")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Export CSV/i }));
    fireEvent.click(screen.getByRole("button", { name: /Export JSON/i }));

    // Confirm clear dialog deletes records
    fireEvent.click(screen.getByRole("button", { name: /Clear analytics/i }));
    fireEvent.click(screen.getByRole("button", { name: /Delete analytics records/i }));

    expect(readPerformanceRecords()).toHaveLength(0);
    expect(readOptimizationComparisons()).toHaveLength(0);

    clearAllAnalytics();
  });

  it("requires explicit user approval before applying Prompt Optimizer output in Cost Advisor", async () => {
    render(<LEscanorChat threadId="optimizer-ui-test" />);

    const chatInput = (await screen.findByPlaceholderText(
      "Address L-Escanor...",
    )) as HTMLTextAreaElement;
    const verboseText =
      "Hi L-Escanor, could you please help me in order to refactor this function? Thank you!";
    fireEvent.change(chatInput, { target: { value: verboseText } });

    fireEvent.click(screen.getByRole("button", { name: /cost advisor/i }));
    expect(screen.getByText(/Prompt Optimizer \(balanced mode\)/i)).toBeInTheDocument();

    // Must not overwrite composer automatically before explicit button click
    expect(chatInput.value).toBe(verboseText);

    fireEvent.click(screen.getByRole("button", { name: /Apply optimized prompt/i }));
    expect(chatInput.value).not.toBe(verboseText);
    expect(chatInput.value).toContain("refactor this function");
    expect(readOptimizationComparisons()).toHaveLength(1);
  });
});
