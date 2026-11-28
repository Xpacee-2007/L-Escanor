import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Cpu } from "lucide-react";
import { useEffect, useState } from "react";

import { ModelHubPanel } from "@/components/model-hub-panel";
import { SolarEclipseLogo } from "@/components/solar-eclipse-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import type { RoutingPolicyConfig } from "@/lib/l-escanor-model-types";
import {
  DEFAULT_CLIENT_POLICY,
  readRoutingPolicyConfig,
  writeRoutingPolicyConfig,
} from "@/lib/l-escanor-policy-storage";

export const Route = createFileRoute("/models")({
  component: ModelsPage,
});

function ModelsPage() {
  const [policy, setPolicy] = useState<RoutingPolicyConfig>(DEFAULT_CLIENT_POLICY);

  useEffect(() => {
    setPolicy(readRoutingPolicyConfig());
  }, []);

  const handlePolicyChange = (next: RoutingPolicyConfig) => {
    setPolicy(next);
    writeRoutingPolicyConfig(next);
  };

  return (
    <main className="solar-surface min-h-dvh px-4 py-6 text-foreground md:px-8 md:py-10">
      <div className="mx-auto max-w-6xl space-y-8">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-6">
          <div className="flex items-start gap-4">
            <SolarEclipseLogo variant="symbol" size="md" animated={false} className="mt-1" />
            <div>
              <p className="text-xs font-bold tracking-[0.22em] text-solar-deep dark:text-solar">
                SOLAR SOVEREIGN · ORCHESTRATION
              </p>
              <h1 className="mt-1.5 flex items-center gap-3 font-display text-3xl font-extrabold">
                <Cpu className="size-7 text-solar-deep dark:text-solar" />
                Model Hub
              </h1>
              <p className="mt-1.5 text-sm text-muted-foreground">
                Inspect discovered local Ollama models, free-tier cloud providers, and routing
                safeguards.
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

        <ModelHubPanel policy={policy} onPolicyChange={handlePolicyChange} />
      </div>
    </main>
  );
}
