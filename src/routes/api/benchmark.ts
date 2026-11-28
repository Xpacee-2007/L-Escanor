import { createFileRoute } from "@tanstack/react-router";

import type { BenchmarkCategory } from "@/lib/l-escanor-benchmark";
import { runModelBenchmarkStream } from "@/lib/l-escanor-benchmark.server";

type BenchmarkRequestBody = {
  modelId?: unknown;
  categories?: unknown;
  localOnly?: unknown;
  allowPaidModels?: unknown;
  timeoutMs?: unknown;
};

const VALID_CATEGORIES = new Set<BenchmarkCategory>([
  "qa",
  "summarization",
  "mathematics",
  "coding",
  "text-analysis",
  "reasoning",
]);

export async function handleBenchmarkRequest(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return Response.json(
      { success: false, reason: "Method not allowed." },
      { status: 405, headers: { Allow: "POST" } },
    );
  }

  let body: BenchmarkRequestBody;
  try {
    body = (await request.json()) as BenchmarkRequestBody;
  } catch {
    return Response.json({ success: false, reason: "Invalid JSON payload." }, { status: 400 });
  }

  const modelId = typeof body.modelId === "string" ? body.modelId.trim() : "";
  if (!modelId) {
    return Response.json(
      { success: false, reason: "A valid modelId is required." },
      { status: 400 },
    );
  }

  const categories = Array.isArray(body.categories)
    ? body.categories.filter(
        (c): c is BenchmarkCategory =>
          typeof c === "string" && VALID_CATEGORIES.has(c as BenchmarkCategory),
      )
    : undefined;

  return runModelBenchmarkStream({
    modelId,
    categories,
    localOnly: body.localOnly === true,
    allowPaidModels: body.allowPaidModels === true,
    ...(typeof body.timeoutMs === "number" ? { timeoutMs: body.timeoutMs } : {}),
    signal: request.signal,
  });
}

export const Route = createFileRoute("/api/benchmark")({
  server: {
    handlers: {
      POST: ({ request }) => handleBenchmarkRequest(request),
    },
  },
});
