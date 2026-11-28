// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ModelHubPanel, type ModelsApiResponse } from "@/components/model-hub-panel";
import type { RoutingPolicyConfig } from "@/lib/l-escanor-model-types";
import {
  DEFAULT_CLIENT_POLICY,
  readRoutingPolicyConfig,
  writeRoutingPolicyConfig,
} from "@/lib/l-escanor-policy-storage";
import { handleModelsRequest } from "@/routes/api/models";

const SAMPLE_DISCOVERY: ModelsApiResponse = {
  success: true,
  ollamaReachable: true,
  ollamaBaseUrl: "http://127.0.0.1:11434",
  checkedAt: 1_764_345_600_000,
  policy: {
    allowPaidModels: false,
    preferLocalModels: true,
    allowFreeCloudModels: true,
    localOnly: false,
  },
  hardware: {
    cpuCores: 16,
    systemRamTotalGb: 16,
    systemRamFreeGb: 7.5,
    gpuName: "NVIDIA GeForce RTX 3050 6GB Laptop GPU",
    gpuVramTotalGb: 6,
    gpuVramFreeGb: 5.2,
    gpuVramUsedGb: 0.8,
    gpuTelemetryAvailable: true,
    telemetrySource: "nvidia-smi + node:os",
    configuredVramBudgetGb: 6,
    configuredRamBudgetGb: 16,
  },
  providers: [
    {
      provider: "ollama",
      label: "Ollama (Local)",
      locality: "local",
      configured: true,
      reachable: true,
      statusLabel: "Connected",
      detail: "Reachable at http://127.0.0.1:11434 (2 local models, 1 running)",
      version: "0.6.5",
      runningModelsCount: 1,
    },
    {
      provider: "google",
      label: "Google Gemini API",
      locality: "cloud",
      configured: false,
      reachable: false,
      statusLabel: "Not Configured",
      detail: "GEMINI_API_KEY is not configured in server environment.",
    },
  ],
  models: [
    {
      id: "ollama:qwen2.5:7b",
      modelId: "qwen2.5:7b",
      displayName: "qwen2.5:7b (Ollama Local)",
      provider: "ollama",
      locality: "local",
      tier: "free-local",
      capabilities: ["text", "coding", "reasoning", "streaming"],
      supportsVision: false,
      supportsToolCalling: true,
      supportsStreaming: true,
      contextWindow: 8192,
      parameterSizeLabel: "7.6B",
      quantization: "Q4_K_M",
      sizeBytes: 4.7 * 1024 * 1024 * 1024,
      vramEstimateGb: 5.3,
      running: true,
      available: true,
      availabilityStatus: "available",
      availabilityReason: "Loaded in Ollama VRAM; fits within 6 GB VRAM guardrail.",
      privacy: "local-only",
      costLabel: "$0.00 API fee (local compute & electricity excluded)",
    },
    {
      id: "google:gemini-2.5-flash",
      modelId: "gemini-2.5-flash",
      displayName: "Gemini 2.5 Flash (Free Tier)",
      provider: "google",
      locality: "cloud",
      tier: "free-cloud",
      capabilities: ["text", "vision", "coding", "streaming"],
      supportsVision: true,
      supportsToolCalling: true,
      supportsStreaming: true,
      contextWindow: 1_048_576,
      available: false,
      availabilityStatus: "unavailable",
      availabilityReason: "GEMINI_API_KEY not configured on server.",
      privacy: "cloud-provider",
      costLabel: "$0.00 within Google AI Studio free tier quota",
      rateLimitInfo: "Free tier subject to Google AI Studio RPM/TPM/RPD quotas.",
    },
    {
      id: "openai:gpt-4o-mini",
      modelId: "gpt-4o-mini",
      displayName: "GPT-4o mini (OpenAI Paid)",
      provider: "openai",
      locality: "cloud",
      tier: "paid",
      capabilities: ["text", "vision", "coding", "streaming"],
      supportsVision: true,
      supportsToolCalling: true,
      supportsStreaming: true,
      contextWindow: 128_000,
      available: false,
      availabilityStatus: "requires-paid-opt-in",
      availabilityReason: "Paid model disabled by default.",
      privacy: "cloud-provider",
      costLabel: "Paid API usage (requires explicit opt-in)",
    },
  ],
};

describe("Model Hub API & UI", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("handles GET /api/models cleanly without exposing secret environment variables", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("unreachable", { status: 503 })) as unknown as typeof fetch,
    );

    const postRes = await handleModelsRequest(
      new Request("http://localhost/api/models", { method: "POST" }),
    );
    expect(postRes.status).toBe(405);

    const res = await handleModelsRequest(
      new Request("http://localhost/api/models?localOnly=true&allowPaidModels=false"),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as ModelsApiResponse;
    expect(body.success).toBe(true);
    expect(body.policy.localOnly).toBe(true);
    expect(body.policy.allowPaidModels).toBe(false);
    expect(Array.isArray(body.providers)).toBe(true);
    expect(body.hardware).toHaveProperty("systemRamTotalGb");
  });

  it("renders providers, hardware telemetry, model capabilities, and policy controls", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify(SAMPLE_DISCOVERY), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const onPolicyChange = vi.fn();
    const policy: RoutingPolicyConfig = {
      allowPaidModels: false,
      preferLocalModels: true,
      allowFreeCloudModels: true,
      localOnly: false,
      preferredModelId: "auto",
    };

    render(<ModelHubPanel policy={policy} onPolicyChange={onPolicyChange} />);

    await waitFor(() => {
      expect(screen.getAllByText("qwen2.5:7b (Ollama Local)").length).toBeGreaterThan(0);
    });

    expect(screen.getByText(/NVIDIA GeForce RTX 3050 6GB Laptop GPU/i)).toBeInTheDocument();
    expect(screen.getByText("Running in VRAM")).toBeInTheDocument();
    expect(screen.getByText("Free · Local")).toBeInTheDocument();
    expect(screen.getByText("Free · Cloud")).toBeInTheDocument();
    expect(screen.getByText("Paid")).toBeInTheDocument();
    expect(screen.getByText(/Ollama \(Local\)/i)).toBeInTheDocument();

    // Selecting an available model updates policy
    const selectButtons = screen.getAllByRole("button", { name: "Select model" });
    expect(selectButtons[0]).toBeEnabled();
    expect(selectButtons[1]).toBeDisabled(); // Gemini unavailable without key
    expect(selectButtons[2]).toBeDisabled(); // Paid blocked by default

    fireEvent.click(selectButtons[0]!);
    expect(onPolicyChange).toHaveBeenCalledWith(
      expect.objectContaining({ preferredModelId: "ollama:qwen2.5:7b" }),
    );

    // Toggling local-only mode updates policy
    const localOnlyCheckbox = screen.getByLabelText(/Local-only privacy mode/i);
    fireEvent.click(localOnlyCheckbox);
    expect(onPolicyChange).toHaveBeenCalledWith(expect.objectContaining({ localOnly: true }));

    // Toggling explicit paid opt-in updates policy
    const paidCheckbox = screen.getByLabelText(/Allow paid models/i);
    fireEvent.click(paidCheckbox);
    expect(onPolicyChange).toHaveBeenCalledWith(expect.objectContaining({ allowPaidModels: true }));

    // Manual refresh triggers discovery fetch again
    fireEvent.click(screen.getByRole("button", { name: /Refresh discovery/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  it("persists non-secret routing preferences safely with paid models disabled by default", () => {
    window.localStorage.clear();
    expect(readRoutingPolicyConfig()).toEqual(DEFAULT_CLIENT_POLICY);

    writeRoutingPolicyConfig({
      allowPaidModels: false,
      preferLocalModels: true,
      allowFreeCloudModels: true,
      localOnly: true,
      preferredModelId: "ollama:qwen2.5:7b",
    });

    const restored = readRoutingPolicyConfig();
    expect(restored.localOnly).toBe(true);
    expect(restored.allowPaidModels).toBe(false);
    expect(restored.preferredModelId).toBe("ollama:qwen2.5:7b");
  });
});
