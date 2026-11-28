import { createFileRoute } from "@tanstack/react-router";

import {
  discoverModelCatalog,
  recommendModelForPrompt,
  type CatalogDiscoveryOptions,
} from "@/lib/l-escanor-model-catalog.server";
import {
  resolveRoutingPolicy,
  type HistoricalModelStat,
} from "@/lib/l-escanor-orchestrator.server";

type RecommendBody = {
  prompt?: unknown;
  hasImages?: unknown;
  localOnly?: unknown;
  allowPaidModels?: unknown;
  historicalStats?: unknown;
};

export async function handleRecommendModelRequest(
  request: Request,
  options: CatalogDiscoveryOptions = {},
): Promise<Response> {
  if (request.method !== "POST") {
    return Response.json(
      { success: false, reason: "Method not allowed." },
      { status: 405, headers: { Allow: "POST" } },
    );
  }

  let body: RecommendBody;
  try {
    body = (await request.json()) as RecommendBody;
  } catch {
    return Response.json({ success: false, reason: "Invalid JSON payload." }, { status: 400 });
  }

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) {
    return Response.json(
      { success: false, reason: "A prompt or task description is required." },
      { status: 400 },
    );
  }

  const policy = resolveRoutingPolicy({
    localOnly: body.localOnly === true,
    allowPaidModels: body.allowPaidModels === true,
  });

  const catalog = await discoverModelCatalog({
    ...options,
    localOnly: policy.localOnly,
    allowPaidModels: policy.allowPaidModels,
  });

  const historicalStats: HistoricalModelStat[] = Array.isArray(body.historicalStats)
    ? body.historicalStats.filter(
        (item): item is HistoricalModelStat =>
          typeof item === "object" &&
          item !== null &&
          typeof (item as HistoricalModelStat).modelId === "string" &&
          typeof (item as HistoricalModelStat).avgLatencyMs === "number" &&
          typeof (item as HistoricalModelStat).sampleCount === "number",
      )
    : [];

  const recommendation = recommendModelForPrompt({
    prompt,
    hasImages: body.hasImages === true,
    catalog,
    prefs: {
      localOnly: policy.localOnly,
      allowPaidModels: policy.allowPaidModels,
    },
    historicalStats,
  });

  return Response.json({
    success: true,
    recommendation,
    hardware: catalog.hardware,
  });
}

export const Route = createFileRoute("/api/models-recommend")({
  server: {
    handlers: {
      POST: ({ request }) => handleRecommendModelRequest(request),
    },
  },
});
