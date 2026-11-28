import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { createThread, readThreads, writeThreads } from "@/lib/l-escanor-storage";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "L-Escanor — Minimum Necessary Intelligence" },
      {
        name: "description",
        content:
          "A proud adaptive AI assistant that finds the minimum sufficient path to a reliable answer.",
      },
      { property: "og:title", content: "L-Escanor — Minimum Necessary Intelligence" },
      {
        property: "og:description",
        content: "A sovereign adaptive AI assistant built for efficient, reliable answers.",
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
    <div className="flex min-h-screen items-center justify-center bg-background">
      <p className="font-display text-xl font-bold text-primary">Raising the sun...</p>
    </div>
  );
}
