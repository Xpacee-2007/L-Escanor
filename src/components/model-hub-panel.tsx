import {
  CheckCircle2,
  Cloud,
  Cpu,
  HardDrive,
  Lock,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import type {
  HardwareSnapshot,
  ModelDescriptor,
  ProviderConnectionStatus,
  RoutingPolicyConfig,
} from "@/lib/l-escanor-model-types";

export type ModelsApiResponse = {
  success: true;
  models: ModelDescriptor[];
  providers: ProviderConnectionStatus[];
  hardware: HardwareSnapshot;
  ollamaReachable: boolean;
  ollamaBaseUrl: string;
  checkedAt: number;
  policy: RoutingPolicyConfig;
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

      {/* Registry List */}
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

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
          >
            {error}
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

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {model.capabilities.map((cap) => (
                        <span key={cap} className="route-chip text-[10px] font-semibold">
                          {cap}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="shrink-0">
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
    </div>
  );
}
