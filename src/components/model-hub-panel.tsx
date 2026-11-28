import {
  Activity,
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  Gauge,
  HardDrive,
  Info,
  Lock,
  Play,
  PowerOff,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  BENCHMARK_SUITE,
  buildModelComparisonRows,
  clearBenchmarkRuns,
  getBenchmarkRoutingStats,
  hardwareMatchesSnapshot,
  readBenchmarkRuns,
  recordBenchmarkRun,
  type BenchmarkCategory,
  type BenchmarkItemResult,
  type BenchmarkRunRecord,
} from "@/lib/l-escanor-benchmark";
import type {
  HardwareSnapshot,
  ModelDescriptor,
  ModelRecommendation,
  ProviderConnectionStatus,
  RoutingPolicyConfig,
} from "@/lib/l-escanor-model-types";

export type ModelsApiResponse = {
  success: true;
  models: ModelDescriptor[];
  providers: ProviderConnectionStatus[];
  hardware: HardwareSnapshot;
  availableDiskGb?: number | null;
  activeInferenceRequests?: number;
  ollamaReachable: boolean;
  ollamaBaseUrl: string;
  checkedAt: number;
  policy: RoutingPolicyConfig;
};

type InspectedModelInfo = {
  modelId: string;
  family: string | null;
  families: string[];
  parameterSize: string | null;
  quantizationLevel: string | null;
  format: string | null;
  contextLength: number | null;
  capabilities: string[];
  hasTemplate: boolean;
};

function formatBytesToGb(bytes: number | undefined): string {
  if (!bytes || !Number.isFinite(bytes)) return "Unknown";
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function tierBadgeClass(tier: ModelDescriptor["tier"]): string {
  switch (tier) {
    case "free-local":
      return "border-success/40 bg-success/10 text-success";
    case "free-cloud":
      return "border-solar/40 bg-solar/10 text-solar-deep dark:text-solar";
    case "paid":
      return "border-warning/40 bg-warning/10 text-warning";
    default:
      return "border-border bg-muted text-muted-foreground";
  }
}

function tierLabel(tier: ModelDescriptor["tier"]): string {
  switch (tier) {
    case "free-local":
      return "Free · Local";
    case "free-cloud":
      return "Free · Cloud";
    case "paid":
      return "Paid";
    default:
      return "Unknown pricing";
  }
}

export function ModelHubPanel({
  policy,
  onPolicyChange,
}: {
  policy: RoutingPolicyConfig;
  onPolicyChange: (next: RoutingPolicyConfig) => void;
}) {
  const [data, setData] = useState<ModelsApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Lifecycle management states
  const [busyModelAction, setBusyModelAction] = useState<string | null>(null);
  const [inspectedInfo, setInspectedInfo] = useState<InspectedModelInfo | null>(null);
  const [removeTarget, setRemoveTarget] = useState<ModelDescriptor | null>(null);
  const [activeRemovalConfirmed, setActiveRemovalConfirmed] = useState(false);

  // Model download (ollama pull) states
  const [pullModelInput, setPullModelInput] = useState("");
  const [pullConfirmOpen, setPullConfirmOpen] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [pullProgress, setPullProgress] = useState<{
    modelId: string;
    status: string;
    percent: number | null;
  } | null>(null);
  const pullAbortRef = useRef<AbortController | null>(null);

  // Recommendation explorer states
  const [recommendPrompt, setRecommendPrompt] = useState("");
  const [recommending, setRecommending] = useState(false);
  const [recommendation, setRecommendation] = useState<ModelRecommendation | null>(null);

  // Comparison & Benchmarking states
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [benchmarkRuns, setBenchmarkRuns] = useState<BenchmarkRunRecord[]>([]);
  const [benchmarkCategories, setBenchmarkCategories] = useState<BenchmarkCategory[]>(
    BENCHMARK_SUITE.map((t) => t.category),
  );
  const [benchmarkRunningModelId, setBenchmarkRunningModelId] = useState<string | null>(null);
  const [benchmarkProgressText, setBenchmarkProgressText] = useState<string | null>(null);
  const [liveBenchmarkItems, setLiveBenchmarkItems] = useState<BenchmarkItemResult[]>([]);
  const benchmarkAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setBenchmarkRuns(readBenchmarkRuns());
  }, []);

  const fetchDiscovery = useCallback(
    async (showToast = false) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          localOnly: String(policy.localOnly),
          allowPaidModels: String(policy.allowPaidModels),
        });
        const response = await fetch(`/api/models?${params.toString()}`);
        const payload = (await response.json().catch(() => null)) as
          ModelsApiResponse | { success?: false; reason?: string } | null;

        if (!response.ok || !payload || payload.success !== true) {
          throw new Error(
            payload && "reason" in payload && payload.reason
              ? payload.reason
              : "Could not load model registry.",
          );
        }

        setData(payload);
        if (showToast) {
          toast.success("Model discovery refreshed.");
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Could not load model registry.";
        setError(msg);
      } finally {
        setLoading(false);
      }
    },
    [policy.allowPaidModels, policy.localOnly],
  );

  useEffect(() => {
    void fetchDiscovery(false);
  }, [fetchDiscovery]);

  const updatePolicy = (patch: Partial<RoutingPolicyConfig>) => {
    const next = { ...policy, ...patch };
    if (next.localOnly && next.preferredModelId && next.preferredModelId !== "auto") {
      const target = data?.models.find((m) => m.id === next.preferredModelId);
      if (target?.locality === "cloud") {
        next.preferredModelId = "auto";
      }
    }
    if (!next.allowPaidModels && next.preferredModelId && next.preferredModelId !== "auto") {
      const target = data?.models.find((m) => m.id === next.preferredModelId);
      if (target?.tier === "paid") {
        next.preferredModelId = "auto";
      }
    }
    onPolicyChange(next);
  };

  const runningLocalModels = useMemo(
    () => (data?.models ?? []).filter((m) => m.provider === "ollama" && m.running),
    [data?.models],
  );

  const comparisonRows = useMemo(
    () =>
      buildModelComparisonRows({
        models: data?.models ?? [],
        selectedIds: compareIds,
        benchmarkRuns,
        currentHardware: data?.hardware ?? null,
      }),
    [benchmarkRuns, compareIds, data?.hardware, data?.models],
  );

  const handleInspectModel = async (model: ModelDescriptor) => {
    setBusyModelAction(model.id);
    try {
      const res = await fetch("/api/models-manage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "inspect", modelId: model.modelId }),
      });
      const payload = (await res.json().catch(() => null)) as
        { success: true; info: InspectedModelInfo } | { success?: false; reason?: string } | null;
      if (!res.ok || !payload || payload.success !== true) {
        toast.error(
          payload && "reason" in payload && payload.reason
            ? payload.reason
            : "Could not inspect model.",
        );
        return;
      }
      setInspectedInfo(payload.info);
    } finally {
      setBusyModelAction(null);
    }
  };

  const handleLoadModel = async (model: ModelDescriptor, forceOnLowMemory = false) => {
    setBusyModelAction(model.id);
    try {
      const res = await fetch("/api/models-manage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "load",
          modelId: model.modelId,
          contextLength: Math.min(model.contextWindow ?? 8192, 8192),
          forceOnLowMemory,
        }),
      });
      const payload = (await res.json().catch(() => null)) as
        { success: true; warning?: string | null } | { success?: false; reason?: string } | null;

      if (!res.ok || !payload || payload.success !== true) {
        toast.error(
          payload && "reason" in payload && payload.reason
            ? payload.reason
            : `Failed to load ${model.modelId}.`,
        );
        return;
      }
      if (payload.warning) {
        toast.warning(`${model.modelId} loaded with resource warning: ${payload.warning}`);
      } else {
        toast.success(`Loaded ${model.modelId} into Ollama memory.`);
      }
      await fetchDiscovery(false);
    } finally {
      setBusyModelAction(null);
    }
  };

  const handleUnloadModel = async (model: ModelDescriptor) => {
    setBusyModelAction(model.id);
    try {
      const res = await fetch("/api/models-manage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "unload", modelId: model.modelId }),
      });
      const payload = (await res.json().catch(() => null)) as
        { success: true } | { success?: false; reason?: string } | null;
      if (!res.ok || !payload || payload.success !== true) {
        toast.error(
          payload && "reason" in payload && payload.reason
            ? payload.reason
            : `Failed to unload ${model.modelId}.`,
        );
        return;
      }
      toast.success(`Unloaded ${model.modelId} from memory.`);
      await fetchDiscovery(false);
    } finally {
      setBusyModelAction(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget) return;
    const isCurrentlySelected = policy.preferredModelId === removeTarget.id;
    setBusyModelAction(removeTarget.id);
    try {
      const res = await fetch("/api/models-manage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "delete",
          modelId: removeTarget.modelId,
          confirmed: true,
          isCurrentlySelected,
          confirmedSelectedRemoval: activeRemovalConfirmed,
        }),
      });
      const payload = (await res.json().catch(() => null)) as
        { success: true } | { success?: false; reason?: string } | null;

      if (!res.ok || !payload || payload.success !== true) {
        toast.error(
          payload && "reason" in payload && payload.reason
            ? payload.reason
            : `Failed to remove ${removeTarget.modelId}.`,
        );
        return;
      }
      if (isCurrentlySelected) {
        updatePolicy({ preferredModelId: "auto" });
      }
      toast.success(`Removed local model ${removeTarget.modelId}.`);
      setRemoveTarget(null);
      setActiveRemovalConfirmed(false);
      await fetchDiscovery(false);
    } finally {
      setBusyModelAction(null);
    }
  };

  const handleStartPull = async () => {
    const modelId = pullModelInput.trim();
    if (!modelId) return;
    setPullConfirmOpen(false);
    setPulling(true);
    setPullProgress({ modelId, status: "Initiating pull...", percent: null });

    const controller = new AbortController();
    pullAbortRef.current = controller;

    try {
      const res = await fetch("/api/models-manage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pull", modelId, confirmed: true }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const errPayload = (await res.json().catch(() => null)) as { reason?: string } | null;
        throw new Error(errPayload?.reason ?? "Could not start model download.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const jsonText = line.slice(6).trim();
          if (!jsonText) continue;
          const evt = JSON.parse(jsonText) as {
            type: string;
            status?: string;
            percent?: number | null;
            reason?: string;
          };
          if (evt.type === "progress") {
            setPullProgress({
              modelId,
              status: evt.status ?? "Downloading",
              percent: evt.percent ?? null,
            });
          } else if (evt.type === "error" || evt.type === "cancelled") {
            throw new Error(evt.reason ?? "Download interrupted.");
          } else if (evt.type === "done") {
            toast.success(`Downloaded ${modelId}.`);
            setPullModelInput("");
            await fetchDiscovery(false);
          }
        }
      }
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      toast.error(
        isAbort
          ? `Cancelled download of ${modelId}.`
          : err instanceof Error
            ? err.message
            : "Download failed.",
      );
    } finally {
      pullAbortRef.current = null;
      setPulling(false);
      setPullProgress(null);
    }
  };

  const handleRunRecommendation = async () => {
    const prompt = recommendPrompt.trim();
    if (!prompt) {
      toast.error("Enter a prompt or task description to test recommendation.");
      return;
    }
    setRecommending(true);
    try {
      const res = await fetch("/api/models-recommend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          localOnly: policy.localOnly,
          allowPaidModels: policy.allowPaidModels,
          historicalStats: getBenchmarkRoutingStats(),
        }),
      });
      const payload = (await res.json().catch(() => null)) as
        | { success: true; recommendation: ModelRecommendation }
        | { success?: false; reason?: string }
        | null;
      if (!res.ok || !payload || payload.success !== true) {
        throw new Error(
          payload && "reason" in payload && payload.reason
            ? payload.reason
            : "Could not compute recommendation.",
        );
      }
      setRecommendation(payload.recommendation);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Recommendation failed.");
    } finally {
      setRecommending(false);
    }
  };

  const handleRunBenchmark = async (model: ModelDescriptor) => {
    if (benchmarkRunningModelId) {
      toast.warning("Wait for the current benchmark to finish or cancel it first.");
      return;
    }
    const controller = new AbortController();
    benchmarkAbortRef.current = controller;
    setBenchmarkRunningModelId(model.id);
    setLiveBenchmarkItems([]);
    setBenchmarkProgressText(`Starting benchmark for ${model.displayName}...`);

    try {
      const res = await fetch("/api/benchmark", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modelId: model.id,
          categories: benchmarkCategories,
          localOnly: policy.localOnly,
          allowPaidModels: policy.allowPaidModels,
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const errPayload = (await res.json().catch(() => null)) as { reason?: string } | null;
        throw new Error(errPayload?.reason ?? "Could not start benchmark.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const jsonText = line.slice(6).trim();
          if (!jsonText) continue;
          const evt = JSON.parse(jsonText) as {
            type: string;
            index?: number;
            total?: number;
            label?: string;
            item?: BenchmarkItemResult;
            run?: BenchmarkRunRecord;
            reason?: string;
          };

          if (evt.type === "running") {
            setBenchmarkProgressText(
              `Running test ${evt.index ?? "?"}/${evt.total ?? "?"}: ${evt.label ?? ""}`,
            );
          } else if (evt.type === "item" && evt.item) {
            setLiveBenchmarkItems((prev) => [...prev, evt.item!]);
          } else if ((evt.type === "complete" || evt.type === "cancelled") && evt.run) {
            recordBenchmarkRun(evt.run);
            setBenchmarkRuns(readBenchmarkRuns());
            toast[evt.type === "complete" ? "success" : "info"](
              evt.type === "complete"
                ? `Benchmark complete for ${model.displayName} (avg score ${evt.run.summary.avgCorrectnessScore}%).`
                : `Benchmark cancelled (${evt.run.summary.testsRun} tests saved).`,
            );
          } else if (evt.type === "error") {
            throw new Error(evt.reason ?? "Benchmark failed.");
          }
        }
      }
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      toast.error(
        isAbort ? "Benchmark cancelled." : err instanceof Error ? err.message : "Benchmark failed.",
      );
    } finally {
      benchmarkAbortRef.current = null;
      setBenchmarkRunningModelId(null);
      setBenchmarkProgressText(null);
    }
  };

  const toggleCompare = (modelId: string) => {
    setCompareIds((prev) =>
      prev.includes(modelId) ? prev.filter((id) => id !== modelId) : [...prev, modelId].slice(-6),
    );
  };

  return (
    <div className="space-y-6">
      {/* Policy & Privacy Guardrails */}
      <section className="solar-card rounded-xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold">Orchestration & Privacy Policy</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Free-First & Local-First routing is enforced server-side. Paid models stay locked
              unless explicitly authorized.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={() => void fetchDiscovery(true)}
          >
            <RefreshCw className={`mr-2 size-4 ${loading ? "animate-spin" : ""}`} />
            Refresh discovery
          </Button>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-background p-3 text-xs">
            <input
              type="checkbox"
              checked={policy.localOnly}
              onChange={(e) => updatePolicy({ localOnly: e.target.checked })}
              className="mt-0.5"
            />
            <span>
              <strong className="flex items-center gap-1.5 text-foreground">
                <Lock className="size-3.5 text-solar-deep dark:text-solar" />
                Local-only privacy mode
              </strong>
              <span className="mt-1 block text-muted-foreground">
                Blocks all external cloud providers (Gemini, OpenRouter, OpenAI).
              </span>
            </span>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-background p-3 text-xs">
            <input
              type="checkbox"
              checked={policy.preferLocalModels}
              onChange={(e) => updatePolicy({ preferLocalModels: e.target.checked })}
              className="mt-0.5"
            />
            <span>
              <strong className="flex items-center gap-1.5 text-foreground">
                <Server className="size-3.5 text-solar-deep dark:text-solar" />
                Prefer local models
              </strong>
              <span className="mt-1 block text-muted-foreground">
                Try local Ollama first, then fall back to free cloud models when permitted.
              </span>
            </span>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-background p-3 text-xs">
            <input
              type="checkbox"
              checked={policy.allowPaidModels}
              onChange={(e) => updatePolicy({ allowPaidModels: e.target.checked })}
              className="mt-0.5"
            />
            <span>
              <strong className="flex items-center gap-1.5 text-foreground">
                <ShieldAlert className="size-3.5 text-warning" />
                Allow paid models (OFF by default)
              </strong>
              <span className="mt-1 block text-muted-foreground">
                Must be enabled explicitly; paid models are never used silently as fallback.
              </span>
            </span>
          </label>
        </div>

        <div className="mt-3 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          {policy.localOnly ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <ShieldCheck className="size-3.5 text-success" />
              Local-only privacy active: prompts never leave this machine.
            </span>
          ) : (
            <span>
              When cloud fallback or a cloud model is selected, request content is sent to that
              external provider (Google Gemini or OpenRouter). Configure keys in a local{" "}
              <code className="rounded bg-background px-1 py-0.5">.env</code> file on the server;
              never paste keys into chat.
            </span>
          )}
        </div>
      </section>

      {/* Hardware & Provider Connection Status */}
      {data && (
        <section className="grid gap-4 lg:grid-cols-5">
          <article className="solar-card rounded-xl p-4 lg:col-span-2">
            <h3 className="flex items-center gap-2 font-display text-sm font-bold">
              <Cpu className="size-4 text-solar-deep dark:text-solar" />
              Hardware Guardrail Envelope
            </h3>
            <dl className="mt-3 space-y-1.5 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">GPU</dt>
                <dd className="font-medium text-foreground">
                  {data.hardware.gpuName ?? "Telemetry unavailable"}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">GPU VRAM (Free / Total)</dt>
                <dd className="font-medium text-foreground">
                  {data.hardware.gpuTelemetryAvailable &&
                  data.hardware.gpuVramFreeGb !== null &&
                  data.hardware.gpuVramTotalGb !== null
                    ? `${data.hardware.gpuVramFreeGb} GB / ${data.hardware.gpuVramTotalGb} GB`
                    : `Unavailable (guardrail: ${data.hardware.configuredVramBudgetGb} GB)`}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">System RAM (Free / Total)</dt>
                <dd className="font-medium text-foreground">
                  {data.hardware.systemRamFreeGb} GB / {data.hardware.systemRamTotalGb} GB
                </dd>
              </div>
              {data.availableDiskGb !== undefined && (
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Free workspace disk</dt>
                  <dd className="font-medium text-foreground">
                    {data.availableDiskGb !== null ? `${data.availableDiskGb} GB` : "Unavailable"}
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Telemetry source</dt>
                <dd className="text-muted-foreground">{data.hardware.telemetrySource}</dd>
              </div>
            </dl>
          </article>

          <div className="grid gap-3 sm:grid-cols-2 lg:col-span-3">
            {data.providers.map((provider) => (
              <article key={provider.provider} className="solar-card rounded-xl p-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <strong className="flex items-center gap-1.5 text-sm text-foreground">
                    {provider.locality === "local" ? (
                      <HardDrive className="size-4 text-solar-deep dark:text-solar" />
                    ) : (
                      <Cloud className="size-4 text-solar-deep dark:text-solar" />
                    )}
                    {provider.label}
                  </strong>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                      provider.reachable
                        ? "border-success/40 bg-success/10 text-success"
                        : "border-border bg-muted text-muted-foreground"
                    }`}
                  >
                    {provider.statusLabel}
                  </span>
                </div>
                <p className="mt-2 text-muted-foreground">{provider.detail}</p>
                {provider.version && (
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Runtime version: {provider.version}
                  </p>
                )}
              </article>
            ))}
          </div>
        </section>
      )}

      {/* Intelligent Task & Hardware Recommendation Tester */}
      <section className="solar-card rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-display text-base font-bold">
              <Sparkles className="size-4 text-solar-deep dark:text-solar" />
              Intelligent Model Recommendation
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Ranks eligible models by correctness/capability, privacy policy, VRAM/RAM headroom,
              cost efficiency, and benchmark speed.
            </p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            type="text"
            value={recommendPrompt}
            onChange={(e) => setRecommendPrompt(e.target.value)}
            placeholder="Describe a task (e.g. Debug async TypeScript code, Summarize 3-page PDF)..."
            aria-label="Recommendation task prompt"
            className="h-9 min-w-64 flex-1 rounded-md border border-border bg-background px-3 text-xs outline-none focus:ring-2 focus:ring-ring"
          />
          <Button
            type="button"
            size="sm"
            variant="solar"
            disabled={recommending || !recommendPrompt.trim()}
            onClick={() => void handleRunRecommendation()}
          >
            {recommending ? "Evaluating..." : "Recommend model"}
          </Button>
        </div>
        {recommendation && (
          <div className="mt-3 rounded-lg border border-solar/40 bg-muted/40 p-3 text-xs">
            <p className="font-bold text-foreground">
              Recommended: {recommendation.recommendedModelName} ({recommendation.provider} ·{" "}
              {recommendation.tier})
            </p>
            <p className="mt-1 text-muted-foreground">{recommendation.reason}</p>
            {recommendation.fallbackModelName && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                Alternative fallback: <strong>{recommendation.fallbackModelName}</strong>
              </p>
            )}
          </div>
        )}
      </section>

      {/* Running Models Section */}
      <section className="solar-card rounded-xl p-5">
        <h2 className="flex items-center gap-2 font-display text-base font-bold">
          <Activity className="size-4 text-solar-deep dark:text-solar" />
          Running Local Models ({runningLocalModels.length})
        </h2>
        {runningLocalModels.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">
            No local Ollama models are currently loaded in memory. Load any installed model below or
            send a chat prompt.
          </p>
        ) : (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {runningLocalModels.map((rm) => (
              <div
                key={`running-${rm.id}`}
                className="flex items-center justify-between gap-3 rounded-lg border border-success/40 bg-success/5 p-3 text-xs"
              >
                <div>
                  <p className="font-bold text-foreground">{rm.displayName}</p>
                  <p className="text-[11px] text-muted-foreground">
                    VRAM: {rm.runningVramBytes ? formatBytesToGb(rm.runningVramBytes) : "Loaded"} ·
                    Context: {rm.contextWindow ?? "Unknown"}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busyModelAction === rm.id}
                  onClick={() => void handleUnloadModel(rm)}
                >
                  <PowerOff className="mr-1.5 size-3.5" />
                  Unload
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Registry List & Lifecycle Controls */}
      <section className="solar-card rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <h2 className="font-display text-lg font-bold">Unified Model Registry</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Active selection:{" "}
              <strong className="text-foreground">
                {policy.preferredModelId && policy.preferredModelId !== "auto"
                  ? policy.preferredModelId
                  : "Auto (Local-First · Free-First)"}
              </strong>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={pullModelInput}
                onChange={(e) => setPullModelInput(e.target.value)}
                placeholder="Pull Ollama model (e.g. llama3.2:3b)"
                aria-label="Pull Ollama model identifier"
                className="h-8 w-56 rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:ring-1 focus:ring-ring"
              />
              {pulling ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => pullAbortRef.current?.abort()}
                >
                  <Square className="mr-1.5 size-3" /> Cancel download
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!pullModelInput.trim()}
                  onClick={() => setPullConfirmOpen(true)}
                >
                  <Download className="mr-1.5 size-3.5" /> Download
                </Button>
              )}
            </div>
            <Button
              type="button"
              variant={
                !policy.preferredModelId || policy.preferredModelId === "auto" ? "solar" : "outline"
              }
              size="sm"
              onClick={() => updatePolicy({ preferredModelId: "auto" })}
            >
              Use Auto Orchestration
            </Button>
          </div>
        </div>

        {pullProgress && (
          <div className="mt-3 rounded-lg border border-solar/40 bg-solar/5 p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">
                Downloading {pullProgress.modelId}: {pullProgress.status}
              </span>
              {pullProgress.percent !== null && <span>{pullProgress.percent}%</span>}
            </div>
            {pullProgress.percent !== null && (
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-solar transition-all"
                  style={{ width: `${pullProgress.percent}%` }}
                />
              </div>
            )}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
          >
            {error}
          </div>
        )}

        {inspectedInfo && (
          <div className="mt-4 rounded-lg border border-border bg-muted/30 p-3 text-xs">
            <div className="flex items-center justify-between">
              <strong className="text-foreground">Inspect: {inspectedInfo.modelId}</strong>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setInspectedInfo(null)}
              >
                Close
              </Button>
            </div>
            <p className="mt-1 text-muted-foreground">
              Family: {inspectedInfo.family ?? "Unknown"} · Params:{" "}
              {inspectedInfo.parameterSize ?? "Unknown"} · Quantization:{" "}
              {inspectedInfo.quantizationLevel ?? "Unknown"} · Context length:{" "}
              {inspectedInfo.contextLength ?? "Unknown"} · Capabilities:{" "}
              {inspectedInfo.capabilities.join(", ") || "Text"}
            </p>
          </div>
        )}

        {loading && !data ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            Discovering local Ollama and configured cloud models...
          </p>
        ) : data && data.models.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            No models discovered. Start Ollama or configure a free cloud API key in{" "}
            <code>.env</code>.
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            {data?.models.map((model) => {
              const selected = policy.preferredModelId === model.id;
              const isLocalOllama = model.provider === "ollama";
              const isCompared = compareIds.includes(model.id);
              const busyThis = busyModelAction === model.id;

              return (
                <article
                  key={model.id}
                  className={`flex flex-wrap items-start justify-between gap-4 rounded-xl border p-4 text-xs transition-colors ${
                    selected ? "border-solar bg-accent/40" : "border-border bg-background/70"
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-foreground">{model.displayName}</h3>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${tierBadgeClass(model.tier)}`}
                      >
                        {tierLabel(model.tier)}
                      </span>
                      {model.running && (
                        <span className="rounded-full border border-success/40 bg-success/10 px-2 py-0.5 text-[10px] font-bold text-success">
                          Running in VRAM
                        </span>
                      )}
                      {!model.available && (
                        <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                          {model.availabilityStatus}
                        </span>
                      )}
                    </div>

                    <p className="text-muted-foreground">{model.availabilityReason}</p>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                      <span>Provider: {model.provider}</span>
                      <span>
                        Context:{" "}
                        {model.contextWindow ? model.contextWindow.toLocaleString() : "Unknown"}
                      </span>
                      {model.family && <span>Family: {model.family}</span>}
                      {model.sizeBytes !== undefined && (
                        <span>Disk size: {formatBytesToGb(model.sizeBytes)}</span>
                      )}
                      {model.vramEstimateGb !== undefined && (
                        <span>Est. RAM/VRAM: ~{model.vramEstimateGb} GB</span>
                      )}
                      {model.quantization && <span>Quant: {model.quantization}</span>}
                      {model.parameterSizeLabel && <span>Params: {model.parameterSizeLabel}</span>}
                      <span>Cost: {model.costLabel}</span>
                      {model.pricing &&
                        model.pricing.inputPricePerMillion !== null &&
                        model.pricing.outputPricePerMillion !== null && (
                          <span>
                            Rate: ${model.pricing.inputPricePerMillion}/1M in · $
                            {model.pricing.outputPricePerMillion}/1M out ({model.pricing.confidence}
                            {model.pricing.lastVerifiedDate
                              ? `, ${model.pricing.lastVerifiedDate}`
                              : ""}
                            )
                          </span>
                        )}
                      {model.pricing && model.pricing.confidence === "unknown" && (
                        <span className="text-warning">Pricing unknown (not treated as free)</span>
                      )}
                    </div>

                    {model.rateLimitInfo && (
                      <p className="text-[11px] text-muted-foreground">{model.rateLimitInfo}</p>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {model.capabilities.map((cap) => (
                        <span key={cap} className="route-chip text-[10px] font-semibold">
                          {cap}
                        </span>
                      ))}
                      <label className="ml-2 inline-flex cursor-pointer items-center gap-1 text-[11px] text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={isCompared}
                          onChange={() => toggleCompare(model.id)}
                        />
                        Compare
                      </label>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {isLocalOllama && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={busyThis}
                          onClick={() => void handleInspectModel(model)}
                          title="Inspect Ollama details"
                        >
                          <Info className="mr-1 size-3.5" /> Inspect
                        </Button>
                        {model.running ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busyThis}
                            onClick={() => void handleUnloadModel(model)}
                          >
                            Unload
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busyThis}
                            onClick={() => void handleLoadModel(model)}
                          >
                            Load
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={busyThis}
                          onClick={() => {
                            setActiveRemovalConfirmed(false);
                            setRemoveTarget(model);
                          }}
                          aria-label={`Remove ${model.modelId}`}
                        >
                          <Trash2 className="size-3.5 text-destructive" />
                        </Button>
                      </>
                    )}

                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!model.available || Boolean(benchmarkRunningModelId)}
                      onClick={() => void handleRunBenchmark(model)}
                    >
                      <Play className="mr-1 size-3" /> Benchmark
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      variant={selected ? "solar" : "outline"}
                      disabled={!model.available}
                      onClick={() => {
                        updatePolicy({ preferredModelId: model.id });
                        toast.success(`Selected ${model.displayName}`);
                      }}
                    >
                      {selected ? (
                        <>
                          <CheckCircle2 className="mr-1.5 size-3.5" /> Selected
                        </>
                      ) : (
                        "Select model"
                      )}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Side-by-Side Model Comparison */}
      <section className="solar-card rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div>
            <h2 className="flex items-center gap-2 font-display text-base font-bold">
              <Gauge className="size-4 text-solar-deep dark:text-solar" />
              Model Comparison Matrix
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Tick <strong>Compare</strong> on models above (or defaults to first 4). Unbenchmarked
              fields show honest labels instead of fabricated scores.
            </p>
          </div>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                <th className="px-3 py-2.5">Model</th>
                <th className="px-3 py-2.5">Throughput</th>
                <th className="px-3 py-2.5">Avg TTFT</th>
                <th className="px-3 py-2.5">Correctness</th>
                <th className="px-3 py-2.5">Context</th>
                <th className="px-3 py-2.5">VRAM Est.</th>
                <th className="px-3 py-2.5">Pricing / Cost</th>
                <th className="px-3 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody>
              {comparisonRows.map((row) => (
                <tr key={row.id} className="border-t border-border">
                  <td className="px-3 py-2.5 font-semibold">
                    {row.displayName}
                    <span className="block text-[10px] font-normal text-muted-foreground">
                      {row.capabilities.join(", ")}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    {row.avgTokensPerSecond !== null
                      ? `${row.avgTokensPerSecond} tok/s`
                      : "Not benchmarked"}
                  </td>
                  <td className="px-3 py-2.5">
                    {row.avgTtftMs !== null ? `${row.avgTtftMs} ms` : "Not benchmarked"}
                  </td>
                  <td className="px-3 py-2.5 font-semibold">
                    {row.avgCorrectnessScore !== null ? (
                      <>
                        {row.avgCorrectnessScore}%
                        {row.hardwareComparableToCurrent === false && (
                          <span className="block text-[10px] font-normal text-warning">
                            Different hardware run
                          </span>
                        )}
                      </>
                    ) : (
                      "Not benchmarked"
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    {row.contextWindow ? row.contextWindow.toLocaleString() : "Unknown"}
                  </td>
                  <td className="px-3 py-2.5">
                    {row.estimatedVramGb !== null ? `~${row.estimatedVramGb} GB` : "N/A (cloud)"}
                  </td>
                  <td className="px-3 py-2.5">
                    {row.pricingClassification}
                    <span className="block text-[10px] text-muted-foreground">
                      {row.costEstimatePer1kTokensLabel}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">{row.available ? "Available" : "Unavailable"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Benchmark Suite Selector & History */}
      <section className="solar-card rounded-xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
          <div>
            <h2 className="flex items-center gap-2 font-display text-base font-bold">
              <Zap className="size-4 text-solar-deep dark:text-solar" />
              Fixed Reproducible Benchmark Suite & History
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              User-initiated only. Evaluates correctness alongside speed under comparable settings;
              records stay separated from chat token analytics.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {benchmarkRunningModelId && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => benchmarkAbortRef.current?.abort()}
              >
                <Square className="mr-1.5 size-3" /> Cancel benchmark
              </Button>
            )}
            {benchmarkRuns.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  clearBenchmarkRuns();
                  setBenchmarkRuns([]);
                  toast.success("Benchmark history cleared.");
                }}
              >
                Clear history
              </Button>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          {BENCHMARK_SUITE.map((test) => {
            const active = benchmarkCategories.includes(test.category);
            return (
              <label
                key={test.id}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1"
              >
                <input
                  type="checkbox"
                  checked={active}
                  onChange={() =>
                    setBenchmarkCategories((prev) =>
                      prev.includes(test.category)
                        ? prev.length > 1
                          ? prev.filter((c) => c !== test.category)
                          : prev
                        : [...prev, test.category],
                    )
                  }
                />
                <span>{test.label}</span>
              </label>
            );
          })}
        </div>

        {benchmarkProgressText && (
          <div className="mt-3 rounded-lg border border-solar/40 bg-solar/5 p-3 text-xs">
            <p className="font-semibold">{benchmarkProgressText}</p>
            {liveBenchmarkItems.length > 0 && (
              <p className="mt-1 text-muted-foreground">
                Completed {liveBenchmarkItems.length} test(s) so far…
              </p>
            )}
          </div>
        )}

        {benchmarkRuns.length === 0 ? (
          <p className="mt-4 text-xs text-muted-foreground">
            No benchmark runs saved yet. Click <strong>Benchmark</strong> on any available model
            above to run the reproducible suite.
          </p>
        ) : (
          <div className="mt-4 space-y-2 text-xs">
            {[...benchmarkRuns].reverse().map((run) => {
              const matchesHw = data?.hardware
                ? hardwareMatchesSnapshot(run.hardwareFingerprint, data.hardware)
                : true;
              return (
                <div
                  key={run.runId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/70 p-3"
                >
                  <div>
                    <p className="font-bold text-foreground">
                      {run.modelDisplayName}{" "}
                      {run.cancelled && (
                        <span className="text-[10px] font-semibold text-warning">(Cancelled)</span>
                      )}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {new Date(run.timestamp).toLocaleString()} · {run.summary.testsPassed}/
                      {run.summary.testsRun} passed · HW:{" "}
                      {run.hardwareFingerprint.gpuName ??
                        `${run.hardwareFingerprint.cpuCores} cores`}
                      {!matchesHw && " (different hardware than current host)"}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-3 text-right">
                    <span>
                      Score: <strong>{run.summary.avgCorrectnessScore}%</strong>
                    </span>
                    <span>
                      Speed:{" "}
                      <strong>
                        {run.summary.avgTokensPerSecond !== null
                          ? `${run.summary.avgTokensPerSecond} tok/s`
                          : "N/A"}
                      </strong>
                    </span>
                    <span>
                      Avg TTFT:{" "}
                      <strong>
                        {run.summary.avgTtftMs !== null ? `${run.summary.avgTtftMs} ms` : "N/A"}
                      </strong>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Download Confirmation Dialog */}
      <AlertDialog open={pullConfirmOpen} onOpenChange={setPullConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm Ollama Model Download</AlertDialogTitle>
            <AlertDialogDescription>
              Download <strong>{pullModelInput.trim()}</strong> from the Ollama registry?
              {data?.availableDiskGb !== null && data?.availableDiskGb !== undefined
                ? ` Available workspace disk: ${data.availableDiskGb} GB.`
                : ""}{" "}
              Ensure you have sufficient disk space and network connectivity before continuing.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleStartPull()}>
              Confirm download
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Removal Confirmation Dialog (with extra confirmation if currently selected) */}
      <AlertDialog
        open={Boolean(removeTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setRemoveTarget(null);
            setActiveRemovalConfirmed(false);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove Installed Local Model?</AlertDialogTitle>
            <AlertDialogDescription>
              Removing <strong>{removeTarget?.modelId}</strong> permanently deletes its local
              weights from Ollama storage. L-Escanor will never re-download it without your
              permission.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {removeTarget && policy.preferredModelId === removeTarget.id && (
            <label className="flex cursor-pointer items-center gap-2 rounded-md border border-warning/40 bg-warning/10 p-2.5 text-xs text-foreground">
              <input
                type="checkbox"
                checked={activeRemovalConfirmed}
                onChange={(e) => setActiveRemovalConfirmed(e.target.checked)}
              />
              <span>
                I confirm removing the <strong>currently selected active model</strong> (chat will
                revert to Auto).
              </span>
            </label>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={
                Boolean(removeTarget && policy.preferredModelId === removeTarget.id) &&
                !activeRemovalConfirmed
              }
              onClick={() => void handleConfirmRemove()}
            >
              Confirm removal
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
