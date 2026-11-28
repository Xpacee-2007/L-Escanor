import { createFileRoute } from "@tanstack/react-router";
import { discoverModelCatalog } from "@/lib/l-escanor-model-catalog.server";
import { resolveRoutingPolicy } from "@/lib/l-escanor-orchestrator.server";

export async function handleModelsRequest(request: Request) {
  if (request.method !== "GET") {
    return Response.json(
      { success: false, reason: "Method not allowed." },
      { status: 405, headers: { Allow: "GET" } },
    );
  }

  const url = new URL(request.url);
  const policy = resolveRoutingPolicy({
    localOnly: url.searchParams.get("localOnly") === "true",
    allowPaidModels: url.searchParams.get("allowPaidModels") === "true",
  });

  const catalog = await discoverModelCatalog({
    localOnly: policy.localOnly,
    allowPaidModels: policy.allowPaidModels,
  });

  return Response.json(
    {
      success: true,
      models: catalog.models,
      providers: catalog.providers,
      hardware: catalog.hardware,
      ollamaReachable: catalog.ollamaReachable,
      ollamaBaseUrl: catalog.ollamaBaseUrl,
      checkedAt: catalog.checkedAt,
      policy,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const Route = createFileRoute("/api/models")({
  server: {
    handlers: {
      GET: ({ request }) => handleModelsRequest(request),
    },
  },
});
