import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";

import { AnalyticsDashboard } from "@/components/analytics-dashboard";
import { SolarEclipseLogo } from "@/components/solar-eclipse-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/performance")({
  component: PerformancePage,
});

function PerformancePage() {
  return (
    <main className="solar-surface min-h-dvh px-4 py-6 text-foreground md:px-8 md:py-10">
      <div className="mx-auto max-w-6xl space-y-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-6">
          <div className="flex items-start gap-4">
            <SolarEclipseLogo variant="symbol" size="md" animated={false} className="mt-1" />
            <div>
              <p className="text-xs font-bold tracking-[0.22em] text-solar-deep dark:text-solar">
                SOLAR SOVEREIGN · TOKEN & COST INTELLIGENCE
              </p>
              <h1 className="mt-1.5 font-display text-3xl font-extrabold">
                Performance & Analytics Dashboard
              </h1>
              <p className="mt-1.5 text-sm text-muted-foreground">
                Local-first token accounting, verified vs unknown API cost tracking, and
                optimization savings from this browser.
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

        <AnalyticsDashboard />
      </div>
    </main>
  );
}
