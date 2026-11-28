import { createFileRoute } from "@tanstack/react-router";

import { checkAvailableDiskSpaceGb, getHardwareSnapshot } from "@/lib/l-escanor-hardware.server";
import {
  discoverModelCatalog,
  type CatalogDiscoveryOptions,
} from "@/lib/l-escanor-model-catalog.server";
import { getActiveInferenceCount } from "@/lib/l-escanor-runtime-state.server";

export async function handleSystemMonitorRequest(
  request: Request,
  options: CatalogDiscoveryOptions = {},
) {
  if (request.method !== "GET") {
    return Response.json(
      { success: false, reason: "Method not allowed." },
      { status: 405, headers: { Allow: "GET" } },
    );
  }

  const url = new URL(request.url);
  const localOnly = url.searchParams.get("localOnly") === "true";
  const allowPaidModels = url.searchParams.get("allowPaidModels") === "true";

  const [hardware, catalog, availableDiskGb] = await Promise.all([
    getHardwareSnapshot({
      ...(options.env ? { env: options.env } : {}),
      ...(options.skipGpuProbe !== undefined ? { skipGpuProbe: options.skipGpuProbe } : {}),
      includeCpuSample: true,
    }),
    discoverModelCatalog({
      ...options,
      localOnly,
      allowPaidModels,
    }),
    checkAvailableDiskSpaceGb(),
  ]);

  const ollamaStatus = catalog.providers.find((p) => p.provider === "ollama");
  const installedLocal = catalog.models.filter((m) => m.provider === "ollama");
  const runningModels = installedLocal.filter((m) => m.running);

  return Response.json(
    {
      success: true,
      timestamp: Date.now(),
      hardware,
      runtime: {
        ollamaReachable: catalog.ollamaReachable,
        ollamaBaseUrl: catalog.ollamaBaseUrl,
        ollamaVersion: ollamaStatus?.version ?? null,
        installedModelsCount: installedLocal.length,
        runningModels: runningModels.map((m) => ({
          id: m.id,
          modelId: m.modelId,
          displayName: m.displayName,
          contextWindow: m.contextWindow,
          runningVramBytes: m.runningVramBytes ?? null,
          vramEstimateGb: m.vramEstimateGb ?? null,
        })),
        activeInferenceRequests: getActiveInferenceCount(),
        availableDiskGb,
      },
      providers: catalog.providers,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const Route = createFileRoute("/api/system-monitor")({
  server: {
    handlers: {
      GET: ({ request }) => handleSystemMonitorRequest(request),
    },
  },
});
