import {
  checkAvailableDiskSpaceGb,
  assessLocalModelResourceFit,
  getHardwareSnapshot,
} from "./l-escanor-hardware.server";
import {
  discoverModelCatalog,
  type CatalogDiscoveryOptions,
} from "./l-escanor-model-catalog.server";
import { getOllamaBaseUrl } from "./providers/ollama.server";

const OLLAMA_NAME_RE = /^(?!.*\.\.)[a-zA-Z0-9][a-zA-Z0-9._/-]{0,118}(?::[a-zA-Z0-9._-]{1,64})?$/;

export function normalizeOllamaModelId(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith("ollama:") ? trimmed.slice(7).trim() : trimmed;
}

export function isValidOllamaModelName(name: string): boolean {
  const normalized = normalizeOllamaModelId(name);
  return OLLAMA_NAME_RE.test(normalized) && !normalized.includes("//");
}

export type OllamaInspectResult = {
  modelId: string;
  family: string | null;
  families: string[];
  parameterSize: string | null;
  quantizationLevel: string | null;
  format: string | null;
  contextLength: number | null;
  capabilities: string[];
  details: Record<string, unknown>;
  hasTemplate: boolean;
};

export async function inspectOllamaModel(options: {
  modelId: string;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
}): Promise<
  { ok: true; info: OllamaInspectResult } | { ok: false; status: number; reason: string }
> {
  const modelId = normalizeOllamaModelId(options.modelId);
  if (!isValidOllamaModelName(modelId)) {
    return { ok: false, status: 400, reason: "Invalid Ollama model identifier." };
  }

  const baseUrl = getOllamaBaseUrl(options.env ?? process.env);
  const fetchImpl = options.fetchImpl ?? fetch;

  try {
    const response = await fetchImpl(`${baseUrl}/api/show`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: modelId }),
    });

    if (!response.ok) {
      return {
        ok: false,
        status: response.status === 404 ? 404 : 502,
        reason: `Ollama could not inspect ${modelId} (HTTP ${response.status}).`,
      };
    }

    const payload = (await response.json()) as {
      details?: Record<string, unknown>;
      model_info?: Record<string, unknown>;
      capabilities?: unknown;
      template?: unknown;
    };

    const details = payload.details ?? {};
    const modelInfo = payload.model_info ?? {};
    let contextLength: number | null = null;
    for (const [k, v] of Object.entries(modelInfo)) {
      if (k.endsWith(".context_length") && typeof v === "number" && Number.isFinite(v) && v > 0) {
        contextLength = v;
        break;
      }
    }

    return {
      ok: true,
      info: {
        modelId,
        family: typeof details["family"] === "string" ? details["family"] : null,
        families: Array.isArray(details["families"])
          ? details["families"].filter((f): f is string => typeof f === "string")
          : [],
        parameterSize:
          typeof details["parameter_size"] === "string" ? details["parameter_size"] : null,
        quantizationLevel:
          typeof details["quantization_level"] === "string" ? details["quantization_level"] : null,
        format: typeof details["format"] === "string" ? details["format"] : null,
        contextLength,
        capabilities: Array.isArray(payload.capabilities)
          ? payload.capabilities.filter((c): c is string => typeof c === "string")
          : [],
        details,
        hasTemplate: typeof payload.template === "string" && payload.template.trim().length > 0,
      },
    };
  } catch {
    return {
      ok: false,
      status: 503,
      reason: `Could not reach Ollama at ${baseUrl} to inspect ${modelId}.`,
    };
  }
}

export async function loadOllamaModel(options: {
  modelId: string;
  contextLength?: number;
  forceOnLowMemory?: boolean;
  discoveryOptions?: CatalogDiscoveryOptions;
}): Promise<
  | {
      ok: true;
      modelId: string;
      loaded: boolean;
      warning: string | null;
      fit: ReturnType<typeof assessLocalModelResourceFit> | null;
    }
  | {
      ok: false;
      status: number;
      reason: string;
      fit?: ReturnType<typeof assessLocalModelResourceFit>;
    }
> {
  const modelId = normalizeOllamaModelId(options.modelId);
  if (!isValidOllamaModelName(modelId)) {
    return { ok: false, status: 400, reason: "Invalid Ollama model identifier." };
  }

  const discoveryOpts = options.discoveryOptions ?? {};
  const env = discoveryOpts.env ?? process.env;
  const fetchImpl = discoveryOpts.fetchImpl ?? fetch;
  const baseUrl = getOllamaBaseUrl(env);
  const contextLength = Math.max(2048, Math.min(32768, options.contextLength ?? 8192));

  const catalog = await discoverModelCatalog({
    ...discoveryOpts,
    localOnly: true,
    allowPaidModels: false,
  });

  if (!catalog.ollamaReachable) {
    return {
      ok: false,
      status: 503,
      reason: `Ollama is unreachable at ${baseUrl}. Start Ollama before loading models.`,
    };
  }

  const target = catalog.models.find(
    (m) => m.provider === "ollama" && (m.modelId === modelId || m.id === options.modelId),
  );
  if (!target) {
    return {
      ok: false,
      status: 404,
      reason: `Local model "${modelId}" is not installed in Ollama.`,
    };
  }

  const runningModels = catalog.models.filter((m) => m.provider === "ollama" && m.running);
  const fit = assessLocalModelResourceFit({
    model: target,
    hardware: catalog.hardware,
    runningModels,
    contextLength,
  });

  const insufficient = fit.fitsVram === false || !fit.fitsRam;
  if (insufficient && !options.forceOnLowMemory) {
    return {
      ok: false,
      status: 409,
      reason: `Insufficient GPU VRAM / RAM headroom to load ${modelId} cleanly at ${contextLength} ctx (${fit.note}). Unload another model or confirm loading anyway.`,
      fit,
    };
  }

  try {
    const response = await fetchImpl(`${baseUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: modelId,
        prompt: "",
        keep_alive: "10m",
        options: { num_ctx: contextLength },
      }),
    });

    if (!response.ok) {
      return {
        ok: false,
        status: 502,
        reason: `Ollama failed to load ${modelId} (HTTP ${response.status}).`,
        fit,
      };
    }

    return {
      ok: true,
      modelId,
      loaded: true,
      warning: fit.concurrentRisk || insufficient ? fit.note : null,
      fit,
    };
  } catch {
    return {
      ok: false,
      status: 503,
      reason: `Failed to communicate with Ollama while loading ${modelId}.`,
    };
  }
}

export async function unloadOllamaModel(options: {
  modelId: string;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
}): Promise<{ ok: true; modelId: string } | { ok: false; status: number; reason: string }> {
  const modelId = normalizeOllamaModelId(options.modelId);
  if (!isValidOllamaModelName(modelId)) {
    return { ok: false, status: 400, reason: "Invalid Ollama model identifier." };
  }

  const baseUrl = getOllamaBaseUrl(options.env ?? process.env);
  const fetchImpl = options.fetchImpl ?? fetch;

  try {
    const response = await fetchImpl(`${baseUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: modelId,
        prompt: "",
        keep_alive: 0,
      }),
    });

    if (!response.ok) {
      return {
        ok: false,
        status: 502,
        reason: `Ollama could not unload ${modelId} (HTTP ${response.status}).`,
      };
    }

    return { ok: true, modelId };
  } catch {
    return {
      ok: false,
      status: 503,
      reason: `Could not reach Ollama at ${baseUrl} to unload ${modelId}.`,
    };
  }
}

export async function removeOllamaModel(options: {
  modelId: string;
  confirmed: boolean;
  isCurrentlySelected?: boolean;
  confirmedSelectedRemoval?: boolean;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
}): Promise<{ ok: true; modelId: string } | { ok: false; status: number; reason: string }> {
  const modelId = normalizeOllamaModelId(options.modelId);
  if (!isValidOllamaModelName(modelId)) {
    return { ok: false, status: 400, reason: "Invalid Ollama model identifier." };
  }

  if (!options.confirmed) {
    return {
      ok: false,
      status: 400,
      reason: "Explicit user confirmation is required before removing any installed model.",
    };
  }

  if (options.isCurrentlySelected && !options.confirmedSelectedRemoval) {
    return {
      ok: false,
      status: 409,
      reason: `${modelId} is currently active. Separate explicit confirmation is required to remove the active model.`,
    };
  }

  const baseUrl = getOllamaBaseUrl(options.env ?? process.env);
  const fetchImpl = options.fetchImpl ?? fetch;

  try {
    const response = await fetchImpl(`${baseUrl}/api/delete`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: modelId }),
    });

    if (!response.ok) {
      return {
        ok: false,
        status: response.status === 404 ? 404 : 502,
        reason: `Ollama could not remove ${modelId} (HTTP ${response.status}).`,
      };
    }

    return { ok: true, modelId };
  } catch {
    return {
      ok: false,
      status: 503,
      reason: `Could not reach Ollama at ${baseUrl} to remove ${modelId}.`,
    };
  }
}

export async function pullOllamaModelResponse(options: {
  modelId: string;
  confirmed: boolean;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
}): Promise<Response> {
  const modelId = normalizeOllamaModelId(options.modelId);
  if (!isValidOllamaModelName(modelId)) {
    return Response.json(
      { success: false, reason: "Invalid Ollama model identifier (e.g. llama3.2:3b)." },
      { status: 400 },
    );
  }

  if (!options.confirmed) {
    return Response.json(
      {
        success: false,
        reason: "Explicit user confirmation is required before downloading any model.",
      },
      { status: 400 },
    );
  }

  const env = options.env ?? process.env;
  const baseUrl = getOllamaBaseUrl(env);
  const fetchImpl = options.fetchImpl ?? fetch;
  const availableDiskGb = await checkAvailableDiskSpaceGb();
  const hardware = await getHardwareSnapshot({ env, skipGpuProbe: true });

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      const send = (event: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };

      send({
        type: "preflight",
        modelId,
        availableDiskGb,
        systemRamFreeGb: hardware.systemRamFreeGb,
        message: `Starting verified Ollama pull for ${modelId}.`,
      });

      try {
        const pullRes = await fetchImpl(`${baseUrl}/api/pull`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: modelId, stream: true }),
          ...(options.signal ? { signal: options.signal } : {}),
        });

        if (!pullRes.ok || !pullRes.body) {
          send({
            type: "error",
            reason: `Ollama rejected pull for ${modelId} (HTTP ${pullRes.status}).`,
          });
          controller.close();
          return;
        }

        const reader = pullRes.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const chunk = JSON.parse(trimmed) as {
                status?: string;
                completed?: number;
                total?: number;
                error?: string;
              };
              if (chunk.error) {
                send({ type: "error", reason: chunk.error });
                controller.close();
                return;
              }
              const total = typeof chunk.total === "number" && chunk.total > 0 ? chunk.total : null;
              const completed = typeof chunk.completed === "number" ? chunk.completed : null;
              const percent =
                total !== null && completed !== null
                  ? Math.min(100, Math.round((completed / total) * 100))
                  : null;
              send({
                type: "progress",
                status: chunk.status ?? "downloading",
                completed,
                total,
                percent,
              });
            } catch {
              // Skip malformed chunk fragments
            }
          }
        }

        send({ type: "done", modelId, status: "completed" });
        controller.close();
      } catch (err) {
        const isAbort = err instanceof Error && err.name === "AbortError";
        send({
          type: isAbort ? "cancelled" : "error",
          reason: isAbort
            ? `Download of ${modelId} was cancelled by user.`
            : `Download interrupted for ${modelId}; verify Ollama is running.`,
        });
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
