
import { createFileRoute } from "@tanstack/react-router";
import { handleEscanorAgent } from "@/lib/l-escanor-agent.server";

export const Route = createFileRoute("/api/agent")({
  server: {
    handlers: {
      POST: ({ request }) => handleEscanorAgent(request),
    },
  },
});
