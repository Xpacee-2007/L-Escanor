import { createFileRoute } from "@tanstack/react-router";
import { handlePromptRebuild } from "@/lib/l-escanor-prompt-rebuilder.server";

export const Route = createFileRoute("/api/prompt-rebuild")({
  server: {
    handlers: {
      POST: ({ request }) => handlePromptRebuild(request),
    },
  },
});
