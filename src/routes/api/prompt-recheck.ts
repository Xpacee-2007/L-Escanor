import { createFileRoute } from "@tanstack/react-router";
import { handlePromptRecheck } from "@/lib/l-escanor-prompt-rechecker.server";

export const Route = createFileRoute("/api/prompt-recheck")({
  server: {
    handlers: {
      POST: ({ request }) => handlePromptRecheck(request),
    },
  },
});
