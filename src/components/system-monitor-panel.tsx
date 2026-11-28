import {
  Activity,
  Cpu,
  Gauge,
  HardDrive,
  MemoryStick,
  RefreshCw,
  Server,
  Thermometer,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { Button } from "@/components/ui/button";
import type { HardwareSnapshot, ProviderConnectionStatus } from "@/lib/l-escanor-model-types";

export type SystemMonitorResponse = {
  success: true;
  timestamp: number;
  hardware: HardwareSnapshot;
  runtime: {
    ollamaReachable: boolean;
    ollamaBaseUrl: string;
    ollamaVersion: string | null;
    installedModelsCount: number;
    runningModels: Array<{
      id: string;
      modelId: string;
      displayName: string;
      contextWindow: number | null;
      runningVramBytes: number | null;
      vramEstimateGb: number | null;
    }>;
    activeInferenceRequests: number;
    availableDiskGb: number | null;
  };
  providers: ProviderConnectionStatus[];
};

type ResourceHistorySample = {
  time: string;
  ramPercent: number;
  cpuPercent: number | null;
  gpuPercent: number | null;
  vramPercent: number | null;
};

function formatMetric(value: number | null | undefined, suffix: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "Unavailable";
  }
  return `${value}${suffix}`;
}

export function SystemMonitorPanel() {
  const [data, setData] = useState<SystemMonitorResponse | null>(null);
  const [history, setHistory] = useState<ResourceHistorySample[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshIntervalMs, setRefreshIntervalMs] = useState<number>(10_000);

  const fetchSnapshot = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/system-monitor");
      const payload = (await response.json().catch(() => null)) as
        SystemMonitorResponse | { success?: false; reason?: string } | null;

      if (!response.ok || !payload || payload.success !== true) {
        throw new Error(
          payload && "reason" in payload && payload.reason
            ? payload.reason
            : "Could not read system telemetry.",
        );
      }

      setData(payload);

      const hw = payload.hardware;
      const vramPercent =
        hw.gpuTelemetryAvailable &&
        hw.gpuVramUsedGb !== null &&
        hw.gpuVramTotalGb !== null &&
        hw.gpuVramTotalGb > 0
          ? Number(((hw.gpuVramUsedGb / hw.gpuVramTotalGb) * 100).toFixed(1))
          : null;

      const sample: ResourceHistorySample = {
        time: new Date(payload.timestamp).toLocaleTimeString(),
        ramPercent: hw.ramUsagePercent ?? 0,
        cpuPercent: hw.cpuUtilizationPercent ?? null,
        gpuPercent: hw.gpuUtilizationPercent ?? null,
        vramPercent,
      };
      setHistory((prev) => [...prev, sample].slice(-24));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Telemetry request failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchSnapshot();
  }, [fetchSnapshot]);

  useEffect(() => {
    if (refreshIntervalMs <= 0) return;

    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      void fetchSnapshot();
    }, refreshIntervalMs);

    return () => window.clearInterval(timer);
  }, [fetchSnapshot, refreshIntervalMs]);

  const hw = data?.hardware;
  const rt = data?.runtime;

  return (
    <div className="space-y-6">
      <section className="solar-card rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold">Live Hardware & Runtime Telemetry</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Uses real OS & `nvidia-smi` counters where available. Unsupported sensors are marked{" "}
              <strong>Unavailable</strong> cleanly without fabrication.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label htmlFor="monitor-refresh-select" className="text-muted-foreground">
              Refresh cadence
            </label>
            <select
              id="monitor-refresh-select"
              value={refreshIntervalMs}
              onChange={(e) => setRefreshIntervalMs(Number(e.target.value))}
              className="h-8 rounded-md border border-border bg-background px-2 text-xs outline-none focus:ring-1 focus:ring-ring"
            >
              <option value={0}>Paused (Manual)</option>
              <option value={5000}>Every 5s</option>
              <option value={10000}>Every 10s</option>
              <option value={30000}>Every 30s</option>
            </select>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={loading}
              onClick={() => void fetchSnapshot()}
            >
              <RefreshCw className={`mr-1.5 size-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh now
            </Button>
          </div>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
        >
          {error}
        </div>
      )}

      {hw && rt && (
        <>
          {/* CPU / RAM / GPU / Runtime cards */}
          <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <article className="solar-card rounded-xl p-4 text-xs">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="font-semibold">CPU</span>
                <Cpu className="size-4 text-solar-deep dark:text-solar" />
              </div>
              <p className="mt-2 font-display text-2xl font-extrabold">
                {formatMetric(hw.cpuUtilizationPercent, "%")}
              </p>
              <dl className="mt-3 space-y-1 text-[11px] text-muted-foreground">
                <div className="flex justify-between gap-2">
                  <dt>Model</dt>
                  <dd className="truncate font-medium text-foreground">
                    {hw.cpuModel ?? "Unavailable"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Logical cores</dt>
                  <dd className="font-medium text-foreground">{hw.cpuCores}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Load avg (1/5/15m)</dt>
                  <dd className="font-medium text-foreground">
                    {hw.loadAverage ? hw.loadAverage.join(" / ") : "Unavailable on platform"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Process RSS / Heap</dt>
                  <dd className="font-medium text-foreground">
                    {hw.processMemoryRssMb !== undefined
                      ? `${hw.processMemoryRssMb} MB / ${hw.processHeapUsedMb ?? 0} MB`
                      : "Unavailable"}
                  </dd>
                </div>
              </dl>
            </article>

            <article className="solar-card rounded-xl p-4 text-xs">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="font-semibold">System RAM</span>
                <MemoryStick className="size-4 text-solar-deep dark:text-solar" />
              </div>
              <p className="mt-2 font-display text-2xl font-extrabold">
                {formatMetric(hw.ramUsagePercent, "%")}
              </p>
              <dl className="mt-3 space-y-1 text-[11px] text-muted-foreground">
                <div className="flex justify-between gap-2">
                  <dt>Used / Total</dt>
                  <dd className="font-medium text-foreground">
                    {hw.systemRamUsedGb ?? "—"} GB / {hw.systemRamTotalGb} GB
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Available</dt>
                  <dd className="font-medium text-foreground">{hw.systemRamFreeGb} GB</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Free disk (workspace)</dt>
                  <dd className="font-medium text-foreground">
                    {rt.availableDiskGb !== null ? `${rt.availableDiskGb} GB` : "Unavailable"}
                  </dd>
                </div>
              </dl>
            </article>

            <article className="solar-card rounded-xl p-4 text-xs">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="font-semibold">GPU & VRAM</span>
                <Gauge className="size-4 text-solar-deep dark:text-solar" />
              </div>
              <p className="mt-2 font-display text-2xl font-extrabold">
                {hw.gpuTelemetryAvailable
                  ? hw.gpuUtilizationPercent !== null && hw.gpuUtilizationPercent !== undefined
                    ? `${hw.gpuUtilizationPercent}%`
                    : "Telemetry partial"
                  : "Unavailable"}
              </p>
              <dl className="mt-3 space-y-1 text-[11px] text-muted-foreground">
                <div className="flex justify-between gap-2">
                  <dt>Adapter</dt>
                  <dd className="truncate font-medium text-foreground">
                    {hw.gpuName ?? "Unavailable"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>VRAM Used / Free / Total</dt>
                  <dd className="font-medium text-foreground">
                    {hw.gpuTelemetryAvailable && hw.gpuVramTotalGb !== null
                      ? `${hw.gpuVramUsedGb ?? 0} / ${hw.gpuVramFreeGb ?? 0} / ${hw.gpuVramTotalGb} GB`
                      : "Unavailable"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="flex items-center gap-1">
                    <Thermometer className="size-3" /> Temp / Power
                  </dt>
                  <dd className="font-medium text-foreground">
                    {hw.gpuTemperatureC !== null && hw.gpuTemperatureC !== undefined
                      ? `${hw.gpuTemperatureC} °C`
                      : "Unavailable"}{" "}
                    ·{" "}
                    {hw.gpuPowerWatts !== null && hw.gpuPowerWatts !== undefined
                      ? `${hw.gpuPowerWatts} W`
                      : "Unavailable"}
                  </dd>
                </div>
              </dl>
            </article>

            <article className="solar-card rounded-xl p-4 text-xs">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="font-semibold">Ollama & Runtime</span>
                <Server className="size-4 text-solar-deep dark:text-solar" />
              </div>
              <p className="mt-2 font-display text-2xl font-extrabold">
                {rt.ollamaReachable ? "Online" : "Offline"}
              </p>
              <dl className="mt-3 space-y-1 text-[11px] text-muted-foreground">
                <div className="flex justify-between gap-2">
                  <dt>Version</dt>
                  <dd className="font-medium text-foreground">
                    {rt.ollamaVersion ?? "Unavailable"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Installed / Running</dt>
                  <dd className="font-medium text-foreground">
                    {rt.installedModelsCount} / {rt.runningModels.length}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Active inference calls</dt>
                  <dd className="font-medium text-foreground">{rt.activeInferenceRequests}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt>Telemetry source</dt>
                  <dd className="truncate">{hw.telemetrySource}</dd>
                </div>
              </dl>
            </article>
          </section>

          {/* Resource History Chart (rendered only when >= 2 real telemetry samples exist) */}
          <section className="solar-card rounded-xl p-5">
            <h3 className="flex items-center gap-2 font-display text-sm font-bold">
              <Activity className="size-4 text-solar-deep dark:text-solar" />
              Resource History (Recent Poll Samples)
            </h3>
            {history.length < 2 ? (
              <p className="mt-4 rounded-lg border border-dashed border-border bg-muted/20 p-5 text-center text-xs text-muted-foreground">
                Waiting for at least 2 real telemetry samples ({history.length}/2 captured) before
                plotting resource history.
              </p>
            ) : (
              <div className="mt-4 h-60 w-full" aria-label="Resource history chart">
                <ResponsiveContainer width="100%" height={240} minWidth={200}>
                  <AreaChart data={history}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                    <XAxis dataKey="time" tick={{ fontSize: 11 }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Area
                      type="monotone"
                      dataKey="ramPercent"
                      name="RAM %"
                      stroke="#d99b26"
                      fill="#d99b26"
                      fillOpacity={0.25}
                    />
                    <Area
                      type="monotone"
                      dataKey="cpuPercent"
                      name="CPU %"
                      stroke="#4f9d69"
                      fill="#4f9d69"
                      fillOpacity={0.2}
                    />
                    <Area
                      type="monotone"
                      dataKey="vramPercent"
                      name="VRAM %"
                      stroke="#c96b2c"
                      fill="#c96b2c"
                      fillOpacity={0.2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </section>

          {/* Running Models + Provider Health */}
          <section className="grid gap-4 lg:grid-cols-2">
            <div className="solar-card rounded-xl p-5 text-xs">
              <h3 className="flex items-center gap-2 font-display text-sm font-bold">
                <HardDrive className="size-4 text-solar-deep dark:text-solar" />
                Currently Loaded Models in Ollama Memory
              </h3>
              {rt.runningModels.length === 0 ? (
                <p className="mt-3 text-muted-foreground">
                  No local models currently loaded in VRAM/RAM.
                </p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {rt.runningModels.map((rm) => (
                    <li
                      key={rm.id}
                      className="flex items-center justify-between rounded-lg border border-border bg-background/70 p-2.5"
                    >
                      <div>
                        <p className="font-semibold text-foreground">{rm.displayName}</p>
                        <p className="text-[11px] text-muted-foreground">
                          Context: {rm.contextWindow ?? "Unknown"}
                        </p>
                      </div>
                      <span className="font-medium text-foreground">
                        {rm.runningVramBytes
                          ? `${(rm.runningVramBytes / (1024 * 1024 * 1024)).toFixed(2)} GB VRAM`
                          : "Loaded"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="solar-card rounded-xl p-5 text-xs">
              <h3 className="font-display text-sm font-bold">Provider Connection Status</h3>
              <ul className="mt-3 space-y-2">
                {data.providers.map((p) => (
                  <li
                    key={p.provider}
                    className="flex items-center justify-between rounded-lg border border-border bg-background/70 p-2.5"
                  >
                    <div>
                      <p className="font-semibold text-foreground">{p.label}</p>
                      <p className="text-[11px] text-muted-foreground">{p.detail}</p>
                    </div>
                    <span className="rounded-full border border-border px-2 py-0.5 text-[10px] font-bold">
                      {p.statusLabel}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
