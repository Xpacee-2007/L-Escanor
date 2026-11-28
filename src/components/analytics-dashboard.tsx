import {
  Activity,
  AlertTriangle,
  BarChart3,
  Clock,
  Coins,
  Cpu,
  Download,
  FileJson,
  FileSpreadsheet,
  Gauge,
  Layers,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  aggregateAnalytics,
  clearAllAnalytics,
  exportAnalyticsToCsv,
  exportAnalyticsToJson,
  filterByDateRange,
  loadStoredAnalytics,
  type AnalyticsDateFilter,
  type OptimizationHistoryEntry,
} from "@/lib/l-escanor-analytics";
import { formatUsd } from "@/lib/l-escanor-cost";
import {
  clearBenchmarkRuns,
  readBenchmarkRuns,
  type BenchmarkRunRecord,
} from "@/lib/l-escanor-benchmark";
import type { PerformanceRecord } from "@/lib/l-escanor-performance";

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function formatLatency(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`;
}

function costBadgeText(record: PerformanceRecord): { label: string; toneClass: string } {
  if (record.costStatus === "free-local" || record.pricingClassification === "free-local") {
    return {
      label: "$0.00 API · Free Local",
      toneClass: "border-success/40 bg-success/10 text-success",
    };
  }
  if (record.costStatus === "free-within-quota" || record.pricingClassification === "free-cloud") {
    return {
      label: "$0.00 API · Free Quota",
      toneClass: "border-solar/40 bg-solar/10 text-solar-deep dark:text-solar",
    };
  }
  if (
    (record.costStatus === "known" || record.costStatus === "estimated") &&
    typeof record.estimatedCostUsd === "number"
  ) {
    return {
      label: `${formatUsd(record.estimatedCostUsd)} (${record.costStatus === "known" ? "Known" : "Est."})`,
      toneClass: "border-warning/40 bg-warning/10 text-warning",
    };
  }
  return {
    label: "Cost Unknown",
    toneClass: "border-destructive/40 bg-destructive/10 text-destructive",
  };
}

export function AnalyticsDashboard() {
  const [records, setRecords] = useState<PerformanceRecord[]>([]);
  const [comparisons, setComparisons] = useState<OptimizationHistoryEntry[]>([]);
  const [benchmarkRuns, setBenchmarkRuns] = useState<BenchmarkRunRecord[]>([]);
  const [dateFilter, setDateFilter] = useState<AnalyticsDateFilter>({ preset: "all" });

  useEffect(() => {
    const loaded = loadStoredAnalytics();
    setRecords(loaded.records);
    setComparisons(loaded.comparisons);
    setBenchmarkRuns(readBenchmarkRuns());
  }, []);

  const filteredRecords = useMemo(
    () => filterByDateRange(records, dateFilter),
    [dateFilter, records],
  );
  const filteredComparisons = useMemo(
    () => filterByDateRange(comparisons, dateFilter),
    [comparisons, dateFilter],
  );

  const summary = useMemo(
    () => aggregateAnalytics(filteredRecords, filteredComparisons),
    [filteredComparisons, filteredRecords],
  );

  const localityChartData = useMemo(
    () =>
      [
        { name: "Local", requests: summary.localRequests },
        { name: "Cloud", requests: summary.cloudRequests },
      ].filter((d) => summary.totalRequests > 0),
    [summary.cloudRequests, summary.localRequests, summary.totalRequests],
  );

  const measurementChartData = useMemo(
    () =>
      summary.totalRequests > 0
        ? [
            {
              name: "Actual usage",
              requests: summary.actualMeasurementCount,
              tokens: summary.actualMeasuredTokens,
            },
            {
              name: "Estimated (chars/4)",
              requests: summary.estimatedMeasurementCount,
              tokens: summary.estimatedOnlyTokens,
            },
          ]
        : [],
    [
      summary.actualMeasuredTokens,
      summary.actualMeasurementCount,
      summary.estimatedMeasurementCount,
      summary.estimatedOnlyTokens,
      summary.totalRequests,
    ],
  );

  const handleExportCsv = () => {
    const csv = exportAnalyticsToCsv(filteredRecords);
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload(`escanor-analytics-${stamp}.csv`, csv, "text/csv;charset=utf-8");
    toast.success("Analytics exported as CSV.");
  };

  const handleExportJson = () => {
    const json = exportAnalyticsToJson(filteredRecords, filteredComparisons);
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload(`escanor-analytics-${stamp}.json`, json, "application/json;charset=utf-8");
    toast.success("Analytics exported as JSON.");
  };

  const handleClearAll = () => {
    clearAllAnalytics();
    clearBenchmarkRuns();
    setRecords([]);
    setComparisons([]);
    setBenchmarkRuns([]);
    toast.success("Local analytics records cleared.");
  };

  return (
    <div className="space-y-8">
      {/* Controls Bar: Date Filters + Export + Clear */}
      <section className="solar-card rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-base font-bold">Filter & Data Controls</h2>
            <p className="text-xs text-muted-foreground">
              Stored locally in browser storage (`l-escanor-performance-v1` &
              `l-escanor-optimization-v1`). Never uploads prompts or stores API credentials.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={handleExportCsv}>
              <FileSpreadsheet className="mr-2 size-4" />
              Export CSV
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={handleExportJson}>
              <FileJson className="mr-2 size-4" />
              Export JSON
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={records.length === 0 && comparisons.length === 0}
                >
                  <Trash2 className="mr-2 size-4 text-destructive" />
                  Clear analytics
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Clear all local analytics records?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This permanently removes {records.length} request record
                    {records.length === 1 ? "" : "s"} and {comparisons.length} optimization
                    comparison{comparisons.length === 1 ? "" : "s"} from local browser storage.
                    Conversations and Memory Vault entries are not affected.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={handleClearAll}>
                    Delete analytics records
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {(
            [
              { id: "all", label: "All time" },
              { id: "today", label: "Today" },
              { id: "7d", label: "Last 7 days" },
              { id: "30d", label: "Last 30 days" },
              { id: "custom", label: "Custom dates" },
            ] as const
          ).map((preset) => (
            <Button
              key={preset.id}
              type="button"
              size="sm"
              variant={dateFilter.preset === preset.id ? "solar" : "outline"}
              onClick={() =>
                setDateFilter((prev) => ({
                  ...prev,
                  preset: preset.id,
                }))
              }
            >
              {preset.label}
            </Button>
          ))}

          {dateFilter.preset === "custom" && (
            <div className="flex flex-wrap items-center gap-2 pl-2 text-xs">
              <label className="flex items-center gap-1.5">
                <span className="text-muted-foreground">From</span>
                <input
                  type="date"
                  aria-label="Filter start date"
                  value={dateFilter.startDate ?? ""}
                  onChange={(e) =>
                    setDateFilter((prev) => ({ ...prev, startDate: e.target.value }))
                  }
                  className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                />
              </label>
              <label className="flex items-center gap-1.5">
                <span className="text-muted-foreground">To</span>
                <input
                  type="date"
                  aria-label="Filter end date"
                  value={dateFilter.endDate ?? ""}
                  onChange={(e) => setDateFilter((prev) => ({ ...prev, endDate: e.target.value }))}
                  className="h-8 rounded-md border border-border bg-background px-2 text-xs"
                />
              </label>
            </div>
          )}
        </div>
      </section>

      {/* Primary KPI Cards */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          title="Total requests"
          value={String(summary.totalRequests)}
          subtext={`${summary.deterministicRequests} deterministic · ${summary.aiRequests} AI models`}
          icon={<Activity />}
        />
        <Metric
          title="Total tokens"
          value={summary.totalTokens.toLocaleString()}
          subtext={`${summary.totalInputTokens.toLocaleString()} in / ${summary.totalOutputTokens.toLocaleString()} out`}
          icon={<Layers />}
        />
        <Metric
          title="Known API cost"
          value={formatUsd(summary.totalKnownCostUsd)}
          subtext={`${summary.freeRequests} free · ${summary.paidRequests} paid · ${summary.unknownCostRequests} unknown`}
          icon={<Coins />}
        />
        <Metric
          title="Avg latency & fallback"
          value={formatLatency(summary.averageLatencyMs)}
          subtext={`${summary.fallbackCount} fallback (${summary.fallbackRatePercent}%)`}
          icon={<Clock />}
        />
      </section>

      {/* Honest Cost & Measurement Disclosures */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="solar-card rounded-xl p-5">
          <h3 className="flex items-center gap-2 font-display text-sm font-bold">
            <ShieldCheck className="size-4 text-solar-deep dark:text-solar" />
            Actual vs Estimated Measurement Breakdown
          </h3>
          <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg border border-border bg-background/70 p-3">
              <p className="text-muted-foreground">Actual (provider-reported)</p>
              <p className="mt-1 font-display text-xl font-bold">
                {summary.actualMeasurementCount} reqs
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {summary.actualMeasuredTokens.toLocaleString()} tokens verified
              </p>
            </div>
            <div className="rounded-lg border border-border bg-background/70 p-3">
              <p className="text-muted-foreground">Estimated (~chars/4 heuristic)</p>
              <p className="mt-1 font-display text-xl font-bold">
                {summary.estimatedMeasurementCount} reqs
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {summary.estimatedOnlyTokens.toLocaleString()} heuristic est. tokens
              </p>
            </div>
          </div>
          {(summary.totalCachedInputTokens > 0 || summary.totalReasoningTokens > 0) && (
            <p className="mt-3 text-xs text-muted-foreground">
              Detailed provider tokens: {summary.totalCachedInputTokens.toLocaleString()} cached
              input · {summary.totalReasoningTokens.toLocaleString()} reasoning tokens.
            </p>
          )}
          <p className="mt-2 text-[11px] text-muted-foreground">
            Heuristic token estimates (`chars / 4`) are fallback approximations only and are never
            labeled as exact counts.
          </p>
        </div>

        <div className="solar-card rounded-xl p-5">
          <h3 className="flex items-center gap-2 font-display text-sm font-bold">
            <Cpu className="size-4 text-solar-deep dark:text-solar" />
            Local vs Cloud & Cost Accounting Notice
          </h3>
          <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg border border-border bg-background/70 p-3">
              <p className="text-muted-foreground">Local execution</p>
              <p className="mt-1 font-display text-xl font-bold">{summary.localRequests} reqs</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                $0.00 API fee (hardware & electricity excluded)
              </p>
            </div>
            <div className="rounded-lg border border-border bg-background/70 p-3">
              <p className="text-muted-foreground">Cloud execution</p>
              <p className="mt-1 font-display text-xl font-bold">{summary.cloudRequests} reqs</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Known API spend: {formatUsd(summary.totalKnownCostUsd)}
              </p>
            </div>
          </div>

          {summary.unknownCostRequests > 0 ? (
            <div
              role="status"
              className="mt-3 flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-2.5 text-xs text-foreground"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
              <span>
                <strong>{summary.unknownCostRequests}</strong> request
                {summary.unknownCostRequests === 1 ? " has" : "s have"} unknown pricing and{" "}
                {summary.unknownCostRequests === 1 ? "is" : "are"} excluded from{" "}
                {formatUsd(summary.totalKnownCostUsd)} known spend (missing pricing is never counted
                as $0.00).
              </span>
            </div>
          ) : (
            <p className="mt-3 text-[11px] text-muted-foreground">
              Local Ollama models have $0.00 API-provider cost; local electricity and GPU/RAM
              compute costs are separated and not billed.
            </p>
          )}
        </div>
      </section>

      {/* Prompt & Context Optimization Impact */}
      <section className="grid gap-4 md:grid-cols-2">
        <div className="solar-card rounded-xl p-5">
          <h3 className="flex items-center gap-2 font-display text-sm font-bold">
            <Sparkles className="size-4 text-solar-deep dark:text-solar" />
            Prompt Optimization Statistics
          </h3>
          <dl className="mt-3 grid grid-cols-3 gap-3 text-xs">
            <div>
              <dt className="text-muted-foreground">Comparisons</dt>
              <dd className="mt-1 font-display text-xl font-bold">
                {summary.promptOptimizationStats.comparisonsCount}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Est. tokens saved</dt>
              <dd className="mt-1 font-display text-xl font-bold">
                ~{summary.promptOptimizationStats.estimatedTokensSaved.toLocaleString()}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Avg reduction</dt>
              <dd className="mt-1 font-display text-xl font-bold">
                {summary.promptOptimizationStats.averageReductionPercent !== null
                  ? `${summary.promptOptimizationStats.averageReductionPercent}%`
                  : "N/A"}
              </dd>
            </div>
          </dl>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Prompt optimization savings use heuristic comparison (`chars/4`) and require explicit
            user approval before applying.
          </p>
        </div>

        <div className="solar-card rounded-xl p-5">
          <h3 className="flex items-center gap-2 font-display text-sm font-bold">
            <Zap className="size-4 text-solar-deep dark:text-solar" />
            Conversation Context Optimization
          </h3>
          <dl className="mt-3 grid grid-cols-3 gap-3 text-xs">
            <div>
              <dt className="text-muted-foreground">Optimized reqs</dt>
              <dd className="mt-1 font-display text-xl font-bold">
                {summary.contextOptimizationStats.optimizedRequests}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Turns condensed</dt>
              <dd className="mt-1 font-display text-xl font-bold">
                {summary.contextOptimizationStats.summarizedMessagesTotal +
                  summary.contextOptimizationStats.deduplicatedMessagesTotal}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Est. ctx saved</dt>
              <dd className="mt-1 font-display text-xl font-bold">
                ~{summary.contextOptimizationStats.estimatedTokensSaved.toLocaleString()}
              </dd>
            </div>
          </dl>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Preserves recent messages and explicit constraints while summarizing older segments to
            fit each selected model&apos;s context window.
          </p>
        </div>
      </section>

      {/* Interactive Recharts Analytics */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="solar-card rounded-xl p-5">
          <h3 className="flex items-center gap-2 font-display text-sm font-bold">
            <BarChart3 className="size-4 text-solar-deep dark:text-solar" />
            Token Usage Over Time (Input vs Output)
          </h3>
          {summary.dailySeries.length === 0 ? (
            <EmptyChartNotice message="Send a chat message to chart daily input vs output token usage." />
          ) : (
            <div className="mt-4 h-60 w-full" aria-label="Token usage over time chart">
              <ResponsiveContainer width="100%" height={240} minWidth={200}>
                <AreaChart data={summary.dailySeries}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="inputTokens"
                    name="Input tokens"
                    stackId="1"
                    stroke="#d99b26"
                    fill="#d99b26"
                    fillOpacity={0.35}
                  />
                  <Area
                    type="monotone"
                    dataKey="outputTokens"
                    name="Output tokens"
                    stackId="1"
                    stroke="#4f9d69"
                    fill="#4f9d69"
                    fillOpacity={0.35}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="solar-card rounded-xl p-5">
          <h3 className="flex items-center gap-2 font-display text-sm font-bold">
            <Coins className="size-4 text-solar-deep dark:text-solar" />
            Known API Cost Over Time (USD)
          </h3>
          {summary.dailySeries.length === 0 ? (
            <EmptyChartNotice message="No recorded cost series yet. Local & free-tier models incur $0.00 API fees." />
          ) : (
            <div className="mt-4 h-60 w-full" aria-label="Known API cost over time chart">
              <ResponsiveContainer width="100%" height={240} minWidth={200}>
                <BarChart data={summary.dailySeries}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar
                    dataKey="knownCostUsd"
                    name="Known cost (USD)"
                    fill="#d99b26"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="solar-card rounded-xl p-5">
          <h3 className="flex items-center gap-2 font-display text-sm font-bold">
            <Gauge className="size-4 text-solar-deep dark:text-solar" />
            Usage by Provider
          </h3>
          {summary.providerBreakdown.length === 0 ? (
            <EmptyChartNotice message="No provider usage recorded yet." />
          ) : (
            <div className="mt-4 h-56 w-full" aria-label="Usage by provider chart">
              <ResponsiveContainer width="100%" height={224} minWidth={200}>
                <BarChart data={summary.providerBreakdown}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="requests" name="Requests" fill="#d99b26" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="solar-card rounded-xl p-5">
          <h3 className="flex items-center gap-2 font-display text-sm font-bold">
            <Download className="size-4 text-solar-deep dark:text-solar" />
            Local vs Cloud & Measurement Source
          </h3>
          {localityChartData.length === 0 ? (
            <EmptyChartNotice message="No execution or measurement distribution recorded yet." />
          ) : (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="h-52 w-full" aria-label="Local versus cloud execution chart">
                <ResponsiveContainer width="100%" height={208} minWidth={160}>
                  <BarChart data={localityChartData}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="requests" name="Requests" fill="#4f9d69" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="h-52 w-full" aria-label="Actual versus estimated usage chart">
                <ResponsiveContainer width="100%" height={208} minWidth={160}>
                  <BarChart data={measurementChartData}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="requests" name="Requests" fill="#c98a2c" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Breakdown Tables: Provider, Model, Task */}
      <section className="grid gap-4 lg:grid-cols-3">
        <BreakdownCard title="Provider Breakdown" rows={summary.providerBreakdown} />
        <BreakdownCard title="Model Breakdown" rows={summary.modelBreakdown} />
        <BreakdownCard title="Task Category Breakdown" rows={summary.taskBreakdown} />
      </section>

      {/* Before-and-After Optimization Comparisons */}
      <section className="solar-card overflow-hidden rounded-xl">
        <div className="border-b border-border p-5">
          <h2 className="font-display text-lg font-bold">
            Before-and-After Prompt Optimization History
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            All reductions below compare heuristic token estimates (`chars/4`) before and after
            explicit user approval.
          </p>
        </div>
        {filteredComparisons.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            No applied prompt optimizations yet. Open <strong>Cost Advisor</strong> in chat to
            compare and apply an optimization mode.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Mode</th>
                  <th className="px-4 py-3">Original (est.)</th>
                  <th className="px-4 py-3">Optimized (est.)</th>
                  <th className="px-4 py-3">Reduction (%)</th>
                  <th className="px-4 py-3">Method</th>
                  <th className="px-4 py-3">Optimized preview</th>
                </tr>
              </thead>
              <tbody>
                {[...filteredComparisons].reverse().map((item) => (
                  <tr key={item.id} className="border-t border-border">
                    <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">
                      {new Date(item.timestamp).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 font-semibold capitalize">{item.mode}</td>
                    <td className="px-4 py-2.5">
                      ~{item.originalTokens} tok ({item.originalLength} chars)
                    </td>
                    <td className="px-4 py-2.5">
                      ~{item.optimizedTokens} tok ({item.optimizedLength} chars)
                    </td>
                    <td className="px-4 py-2.5 font-bold text-success">
                      {item.reductionPercent !== null ? `${item.reductionPercent}%` : "N/A"}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">{item.measurementMethod}</td>
                    <td className="max-w-xs truncate px-4 py-2.5 text-muted-foreground">
                      {item.optimizedPromptPreview}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Recent Requests Audit Table */}
      <section className="solar-card overflow-hidden rounded-xl">
        <div className="border-b border-border p-5">
          <h2 className="font-display text-lg font-bold">Recent Requests Audit Log</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Newest requests appear first (up to 500 records). Prompts themselves are not archived in
            analytics.
          </p>
        </div>
        {filteredRecords.length === 0 ? (
          <p className="p-8 text-center text-sm text-muted-foreground">
            No requests recorded in this range. Return to chat and send a prompt.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Provider / Model</th>
                  <th className="px-4 py-3">Tokens (In / Out)</th>
                  <th className="px-4 py-3">Source</th>
                  <th className="px-4 py-3">Cost</th>
                  <th className="px-4 py-3">Task</th>
                  <th className="px-4 py-3">Latency</th>
                  <th className="px-4 py-3">Route reason</th>
                </tr>
              </thead>
              <tbody>
                {[...filteredRecords].reverse().map((record) => {
                  const inputTokens = record.measuredInputTokens ?? record.estimatedInputTokens;
                  const outputTokens = record.measuredOutputTokens ?? 0;
                  const badge = costBadgeText(record);

                  return (
                    <tr key={record.id} className="border-t border-border">
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                        {new Date(record.timestamp).toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span className="font-semibold text-foreground">{record.route}</span>
                        <span className="block text-[11px] text-muted-foreground">
                          {record.level} · {record.provider}
                          {record.fallbackAttempts && record.fallbackAttempts.length > 0
                            ? ` · fallback (${record.fallbackAttempts.length})`
                            : ""}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {inputTokens} / {outputTokens}
                        {record.cachedInputTokens !== undefined && (
                          <span className="block text-[10px] text-muted-foreground">
                            {record.cachedInputTokens} cached
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                            record.tokenUsageSource === "measured"
                              ? "border-success/40 bg-success/10 text-success"
                              : "border-border bg-muted text-muted-foreground"
                          }`}
                        >
                          {record.tokenUsageSource === "measured" ? "Actual" : "Estimated"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.toneClass}`}
                        >
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 capitalize">{record.task}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {formatLatency(record.latencyMs)}
                      </td>
                      <td className="min-w-60 px-4 py-3 text-muted-foreground">
                        {record.routeReason}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Isolated Model Benchmarks Section (never mixes into user chat KPI totals) */}
      <section className="solar-card overflow-hidden rounded-xl">
        <div className="border-b border-border p-5">
          <h2 className="font-display text-lg font-bold">
            Model Benchmark Performance (Isolated from Chat Usage)
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Benchmark tokens and latency runs are stored separately (`l-escanor-benchmark-v1`) so
            they never inflate normal user chat token or API spend totals above.
          </p>
        </div>
        {benchmarkRuns.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            No benchmark runs recorded yet. Run a benchmark suite from <strong>Model Hub</strong>.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Model / Provider</th>
                  <th className="px-4 py-3">Correctness</th>
                  <th className="px-4 py-3">Speed (tok/s)</th>
                  <th className="px-4 py-3">Avg TTFT</th>
                  <th className="px-4 py-3">Hardware Fingerprint</th>
                </tr>
              </thead>
              <tbody>
                {[...benchmarkRuns].reverse().map((run) => (
                  <tr key={run.runId} className="border-t border-border">
                    <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">
                      {new Date(run.timestamp).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 font-semibold">
                      {run.modelDisplayName}
                      <span className="block text-[10px] font-normal text-muted-foreground">
                        {run.provider} · {run.summary.testsPassed}/{run.summary.testsRun} passed
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-bold">{run.summary.avgCorrectnessScore}%</td>
                    <td className="px-4 py-2.5">
                      {run.summary.avgTokensPerSecond !== null
                        ? `${run.summary.avgTokensPerSecond} tok/s`
                        : "N/A"}
                    </td>
                    <td className="px-4 py-2.5">
                      {run.summary.avgTtftMs !== null ? `${run.summary.avgTtftMs} ms` : "N/A"}
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {run.hardwareFingerprint.gpuName ??
                        `${run.hardwareFingerprint.cpuCores} CPU cores`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Metric({
  title,
  value,
  subtext,
  icon,
}: {
  title: string;
  value: string;
  subtext: string;
  icon: React.ReactNode;
}) {
  return (
    <article className="solar-card rounded-xl p-5">
      <div className="flex items-center justify-between text-muted-foreground">
        <p className="text-sm">{title}</p>
        <span className="size-5 text-solar-deep dark:text-solar">{icon}</span>
      </div>
      <p className="mt-3 font-display text-3xl font-extrabold">{value}</p>
      <p className="mt-1.5 text-xs text-muted-foreground">{subtext}</p>
    </article>
  );
}

function EmptyChartNotice({ message }: { message: string }) {
  return (
    <div className="mt-4 flex h-44 items-center justify-center rounded-lg border border-dashed border-border bg-muted/20 p-4 text-center text-xs text-muted-foreground">
      {message}
    </div>
  );
}

function BreakdownCard({
  title,
  rows,
}: {
  title: string;
  rows: Array<{
    key: string;
    label: string;
    requests: number;
    totalTokens: number;
    knownCostUsd: number;
    unknownCostCount: number;
  }>;
}) {
  return (
    <div className="solar-card rounded-xl p-4">
      <h3 className="font-display text-sm font-bold">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">No records yet.</p>
      ) : (
        <ul className="mt-3 space-y-2 text-xs">
          {rows.slice(0, 8).map((row) => (
            <li
              key={row.key}
              className="flex items-center justify-between gap-2 border-b border-border/60 pb-1.5 last:border-none"
            >
              <span className="min-w-0 truncate font-medium">{row.label}</span>
              <span className="shrink-0 text-muted-foreground">
                {row.requests} req · {row.totalTokens.toLocaleString()} tok ·{" "}
                {row.unknownCostCount > 0 && row.knownCostUsd === 0
                  ? "Unknown $"
                  : formatUsd(row.knownCostUsd)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
