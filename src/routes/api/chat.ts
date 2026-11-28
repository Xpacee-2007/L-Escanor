import { createFileRoute } from "@tanstack/react-router";
import { handleEscanorChat } from "@/lib/l-escanor-chat.server";

export const Route = createFileRoute("/api/chat")({
  server: { handlers: { POST: ({ request }) => handleEscanorChat(request) } },
});
