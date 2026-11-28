import { createFileRoute } from "@tanstack/react-router";

import {
  inspectOllamaModel,
  loadOllamaModel,
  pullOllamaModelResponse,
  removeOllamaModel,
  unloadOllamaModel,
} from "@/lib/l-escanor-model-manager.server";
import type { CatalogDiscoveryOptions } from "@/lib/l-escanor-model-catalog.server";

type ManageBody = {
  action?: unknown;
  modelId?: unknown;
  confirmed?: unknown;
  confirmedSelectedRemoval?: unknown;
  contextLength?: unknown;
  forceOnLowMemory?: unknown;
  isCurrentlySelected?: unknown;
};

export async function handleModelsManageRequest(
  request: Request,
  options: CatalogDiscoveryOptions = {},
): Promise<Response> {
  if (request.method !== "POST") {
    return Response.json(
      { success: false, reason: "Method not allowed." },
      { status: 405, headers: { Allow: "POST" } },
    );
  }

  let body: ManageBody;
  try {
    body = (await request.json()) as ManageBody;
  } catch {
    return Response.json({ success: false, reason: "Invalid JSON payload." }, { status: 400 });
  }

  const action = typeof body.action === "string" ? body.action : "";
  const modelId = typeof body.modelId === "string" ? body.modelId : "";

  if (action === "inspect") {
    const res = await inspectOllamaModel({
      modelId,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.env ? { env: options.env } : {}),
    });
    return res.ok
      ? Response.json({ success: true, info: res.info })
      : Response.json({ success: false, reason: res.reason }, { status: res.status });
  }

  if (action === "load") {
    const res = await loadOllamaModel({
      modelId,
      ...(typeof body.contextLength === "number" ? { contextLength: body.contextLength } : {}),
      forceOnLowMemory: body.forceOnLowMemory === true,
      discoveryOptions: options,
    });
    return res.ok
      ? Response.json({ success: true, ...res })
      : Response.json(
          { success: false, reason: res.reason, ...(res.fit ? { fit: res.fit } : {}) },
          { status: res.status },
        );
  }

  if (action === "unload") {
    const res = await unloadOllamaModel({
      modelId,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.env ? { env: options.env } : {}),
    });
    return res.ok
      ? Response.json({ success: true, modelId: res.modelId })
      : Response.json({ success: false, reason: res.reason }, { status: res.status });
  }

  if (action === "pull") {
    return pullOllamaModelResponse({
      modelId,
      confirmed: body.confirmed === true,
      signal: request.signal,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.env ? { env: options.env } : {}),
    });
  }

  if (action === "delete") {
    const res = await removeOllamaModel({
      modelId,
      confirmed: body.confirmed === true,
      isCurrentlySelected: body.isCurrentlySelected === true,
      confirmedSelectedRemoval: body.confirmedSelectedRemoval === true,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.env ? { env: options.env } : {}),
    });
    return res.ok
      ? Response.json({ success: true, modelId: res.modelId })
      : Response.json({ success: false, reason: res.reason }, { status: res.status });
  }

  return Response.json(
    { success: false, reason: "Unsupported model management action." },
    { status: 400 },
  );
}

export const Route = createFileRoute("/api/models-manage")({
  server: {
    handlers: {
      POST: ({ request }) => handleModelsManageRequest(request),
    },
  },
});
