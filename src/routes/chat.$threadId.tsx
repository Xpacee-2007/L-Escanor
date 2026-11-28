import { createFileRoute } from "@tanstack/react-router";
import { LEscanorChat } from "@/components/l-escanor-chat";

export const Route = createFileRoute("/chat/$threadId")({
  head: () => ({
    meta: [
      { title: "Audience — L-Escanor" },
      {
        name: "description",
        content: "A proud, adaptive AI conversation routed with minimum necessary intelligence.",
      },
      { property: "og:title", content: "Audience — L-Escanor" },
      {
        property: "og:description",
        content: "Speak with L-Escanor, the sovereign adaptive intelligence.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ThreadPage,
});

function ThreadPage() {
  const { threadId } = Route.useParams();
  return <LEscanorChat threadId={threadId} />;
}
