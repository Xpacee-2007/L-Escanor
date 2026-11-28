import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { SolarEclipseLogo } from "@/components/solar-eclipse-logo";
import { createThread, readThreads, writeThreads } from "@/lib/l-escanor-storage";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "L-Escanor — Solar Sovereign" },
      {
        name: "description",
        content:
          "An independent adaptive AI orchestration platform that finds the minimum sufficient path to a reliable answer.",
      },
      { property: "og:title", content: "L-Escanor — Solar Sovereign" },
      {
        property: "og:description",
        content:
          "A sovereign adaptive AI orchestration platform built for efficient, reliable answers.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const navigate = useNavigate();
  useEffect(() => {
    const saved = readThreads();
    const thread = saved[0] ?? createThread();
    if (saved.length === 0) writeThreads([thread]);
    void navigate({ to: "/chat/$threadId", params: { threadId: thread.id }, replace: true });
  }, [navigate]);
  return (
    <div className="solar-surface flex min-h-screen flex-col items-center justify-center gap-4">
      <div className="sun-seal">
        <SolarEclipseLogo variant="symbol" size="lg" />
      </div>
      <p className="font-display text-xl font-bold tracking-[0.14em] text-solar-deep dark:text-solar">
        SOLAR SOVEREIGN
      </p>
    </div>
  );
}
