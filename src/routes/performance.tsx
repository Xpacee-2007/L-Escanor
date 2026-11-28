import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Activity, Clock, Gauge, Zap } from "lucide-react";
import { SolarEclipseLogo } from "@/components/solar-eclipse-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { readPerformanceRecords, type PerformanceRecord } from "@/lib/l-escanor-performance";

export const Route = createFileRoute("/performance")({
  component: PerformancePage,
});

function PerformancePage() {
  const [records, setRecords] = useState<PerformanceRecord[]>([]);

  useEffect(() => {
    setRecords(readPerformanceRecords());
  }, []);

  const stats = useMemo(() => {
    const total = records.length;
    const deterministic = records.filter((r) => r.route === "Deterministic").length;
    const aiModels = records.filter((r) => r.route !== "Deterministic").length;
    const averageLatency = total
      ? Math.round(records.reduce((sum, r) => sum + r.latencyMs, 0) / total)
      : 0;
    const estimatedAvoided = records.reduce((sum, r) => sum + r.estimatedTokensAvoided, 0);

    return { total, deterministic, aiModels, averageLatency, estimatedAvoided };
  }, [records]);

  const formatLatency = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);

  return (
    <main className="solar-surface min-h-dvh px-4 py-6 text-foreground md:px-8 md:py-10">
      <div className="mx-auto max-w-6xl space-y-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-6">
          <div className="flex items-start gap-4">
            <SolarEclipseLogo variant="symbol" size="md" animated={false} className="mt-1" />
            <div>
              <p className="text-xs font-bold tracking-[0.22em] text-solar-deep dark:text-solar">
                SOLAR SOVEREIGN · TELEMETRY
              </p>
              <h1 className="mt-1.5 font-display text-3xl font-extrabold">Performance Dashboard</h1>
              <p className="mt-1.5 text-sm text-muted-foreground">
                Local routing telemetry from this browser.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle compact />
            <Button asChild variant="outline">
              <Link to="/">
                <ArrowLeft className="mr-2 size-4" />
                Return to chat
              </Link>
            </Button>
          </div>
        </header>

        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Metric title="Total requests" value={String(stats.total)} icon={<Activity />} />
          <Metric title="Deterministic" value={String(stats.deterministic)} icon={<Zap />} />
          <Metric title="AI Models" value={String(stats.aiModels)} icon={<Gauge />} />
          <Metric
            title="Average latency"
            value={formatLatency(stats.averageLatency)}
            icon={<Clock />}
          />
        </section>

        <section className="solar-card rounded-xl p-5">
          <h2 className="font-display text-lg font-bold">Efficiency overview</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Estimated tokens avoided:{" "}
            <strong className="text-foreground">{stats.estimatedAvoided}</strong>
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            This is a rough character-based estimate for deterministic answers, not measured
            model-token usage or verified cost savings.
          </p>
          <div className="mt-5 h-3 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-solar transition-all"
              style={{
                width: stats.total ? `${(stats.deterministic / stats.total) * 100}%` : "0%",
              }}
            />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Deterministic share:{" "}
            {stats.total ? `${((stats.deterministic / stats.total) * 100).toFixed(1)}%` : "0%"}
          </p>
        </section>

        <section className="solar-card overflow-hidden rounded-xl">
          <div className="border-b border-border p-5">
            <h2 className="font-display text-lg font-bold">Recent requests</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Newest requests appear first. Up to 500 records are stored locally.
            </p>
          </div>
          {records.length === 0 ? (
            <p className="p-8 text-center text-sm text-muted-foreground">
              No requests recorded yet. Return to chat and send a prompt.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-5 py-3">Time</th>
                    <th className="px-5 py-3">Route</th>
                    <th className="px-5 py-3">Complexity</th>
                    <th className="px-5 py-3">Confidence</th>
                    <th className="px-5 py-3">Route reason</th>
                    <th className="px-5 py-3">Latency</th>
                    <th className="px-5 py-3">Est. avoided</th>
                  </tr>
                </thead>
                <tbody>
                  {[...records].reverse().map((record) => (
                    <tr key={record.id} className="border-t border-border">
                      <td className="whitespace-nowrap px-5 py-3 text-muted-foreground">
                        {new Date(record.timestamp).toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 font-medium">{record.route}</td>
                      <td className="px-5 py-3">{record.complexity}</td>
                      <td className="px-5 py-3">
                        {record.routingConfidence > 0
                          ? `${Math.round(record.routingConfidence * 100)}%`
                          : "Not recorded"}
                      </td>
                      <td className="min-w-64 px-5 py-3 text-muted-foreground">
                        {record.routeReason}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3">
                        {formatLatency(record.latencyMs)}
                      </td>
                      <td className="px-5 py-3">{record.estimatedTokensAvoided}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function Metric({ title, value, icon }: { title: string; value: string; icon: React.ReactNode }) {
  return (
    <article className="solar-card rounded-xl p-5">
      <div className="flex items-center justify-between text-muted-foreground">
        <p className="text-sm">{title}</p>
        <span className="size-5 text-solar-deep dark:text-solar">{icon}</span>
      </div>
      <p className="mt-4 font-display text-3xl font-extrabold">{value}</p>
    </article>
  );
}
