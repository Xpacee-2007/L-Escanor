import { describe, expect, it, vi } from "vitest";
import { MockLanguageModelV3 } from "ai/test";

import { assessLocalModelResourceFit, getHardwareSnapshot } from "@/lib/l-escanor-hardware.server";
import type { DiscoveredModelCatalog } from "@/lib/l-escanor-model-catalog.server";
import type { HardwareSnapshot, ModelDescriptor } from "@/lib/l-escanor-model-types";
import {
  DEFAULT_ROUTING_POLICY,
  planOrchestration,
  resolveRoutingPolicy,
  runWithControlledFallback,
} from "@/lib/l-escanor-orchestrator.server";
import type { ModelProviderAdapter } from "@/lib/providers/provider-types.server";

function mockHardware(overrides: Partial<HardwareSnapshot> = {}): HardwareSnapshot {
  return {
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
    ...overrides,
  };
}

function makeModel(overrides: Partial<ModelDescriptor>): ModelDescriptor {
  return {
    id: "ollama:qwen2.5:7b",
    modelId: "qwen2.5:7b",
    displayName: "qwen2.5:7b (Ollama Local)",
    provider: "ollama",
    locality: "local",
    tier: "free-local",
    capabilities: ["text", "coding", "reasoning", "tool-calling", "streaming"],
    supportsVision: false,
    supportsToolCalling: true,
    supportsStreaming: true,
    contextWindow: 8192,
    available: true,
    availabilityStatus: "available",
    availabilityReason: "Available",
    privacy: "local-only",
    costLabel: "$0.00 API fee",
    ...overrides,
  };
}

function fakeAdapters(): ModelProviderAdapter[] {
  const lm = () => new MockLanguageModelV3({});
  return (["ollama", "google", "openrouter", "openai"] as const).map((id) => ({
    id,
    label: id,
    locality: id === "ollama" ? "local" : "cloud",
    discover: async () => ({
      provider: id,
      status: {
        provider: id,
        label: id,
        locality: id === "ollama" ? "local" : "cloud",
        configured: true,
        reachable: true,
        statusLabel: "Connected",
        detail: "ok",
      },
      models: [],
    }),
    createLanguageModel: () => lm(),
  }));
}

function buildCatalog(
  models: ModelDescriptor[],
  hardware = mockHardware(),
): DiscoveredModelCatalog {
  return {
    models,
    providers: [],
    hardware,
    ollamaReachable: models.some((m) => m.provider === "ollama" && m.available),
    ollamaBaseUrl: "http://127.0.0.1:11434",
    checkedAt: Date.now(),
  };
}

describe("Hardware Awareness & Orchestration Engine", () => {
  it("never fabricates GPU telemetry when GPU probe is skipped or unavailable", async () => {
    const snapshot = await getHardwareSnapshot({ skipGpuProbe: true, env: {} });
    expect(snapshot.gpuTelemetryAvailable).toBe(false);
    expect(snapshot.gpuName).toBeNull();
    expect(snapshot.gpuVramTotalGb).toBeNull();
    expect(snapshot.gpuVramFreeGb).toBeNull();
    expect(snapshot.systemRamTotalGb).toBeGreaterThan(0);
    expect(snapshot.configuredVramBudgetGb).toBe(6);
  });

  it("evaluates VRAM, KV-cache context overhead, and concurrent running models accurately", () => {
    const hardware = mockHardware({ gpuVramFreeGb: 5.5, gpuVramTotalGb: 6 });
    const smallModel = makeModel({
      id: "ollama:qwen2.5vl:3b",
      modelId: "qwen2.5vl:3b",
      sizeBytes: 3.0 * 1024 ** 3,
    });
    const oversizedModel = makeModel({
      id: "ollama:llama3.3:70b",
      modelId: "llama3.3:70b",
      sizeBytes: 40 * 1024 ** 3,
    });

    const smallFit = assessLocalModelResourceFit({
      model: smallModel,
      hardware,
      runningModels: [],
      contextLength: 4096,
    });
    expect(smallFit.fitsVram).toBe(true);
    expect(smallFit.penaltyScore).toBe(0);

    const largeFit = assessLocalModelResourceFit({
      model: oversizedModel,
      hardware,
      runningModels: [smallModel],
      contextLength: 16384,
    });
    expect(largeFit.fitsVram).toBe(false);
    expect(largeFit.penaltyScore).toBeGreaterThan(smallFit.penaltyScore);
  });

  it("keeps allowPaidModels OFF by default in resolveRoutingPolicy", () => {
    expect(DEFAULT_ROUTING_POLICY.allowPaidModels).toBe(false);
    expect(resolveRoutingPolicy(undefined)).toEqual(DEFAULT_ROUTING_POLICY);
    expect(resolveRoutingPolicy({ allowPaidModels: "yes", localOnly: true }).allowPaidModels).toBe(
      false,
    );
    expect(resolveRoutingPolicy({ allowPaidModels: true }).allowPaidModels).toBe(true);
  });

  it("preserves deterministic L0 execution for simple arithmetic and unit conversions", () => {
    const catalog = buildCatalog([]);
    const mathPlan = planOrchestration({
      prompt: "42 * 10",
      hasImages: false,
      policy: DEFAULT_ROUTING_POLICY,
      catalog,
    });
    expect(mathPlan.kind).toBe("deterministic");
    if (mathPlan.kind === "deterministic") {
      expect(mathPlan.localAnswerText).toContain("420");
    }

    const conversionPlan = planOrchestration({
      prompt: "convert 3 km to m",
      hasImages: false,
      policy: DEFAULT_ROUTING_POLICY,
      catalog,
    });
    expect(conversionPlan.kind).toBe("deterministic");
    if (conversionPlan.kind === "deterministic") {
      expect(conversionPlan.localAnswerText).toContain("3,000");
    }
  });

  it("prefers local Ollama over free cloud and penalizes oversized models on 6 GB VRAM", () => {
    const qwen7b = makeModel({
      id: "ollama:qwen2.5:7b",
      modelId: "qwen2.5:7b",
      displayName: "qwen2.5:7b (Ollama Local)",
      sizeBytes: 4.5 * 1024 ** 3,
      vramEstimateGb: 5.1,
    });
    const oversizedLocal = makeModel({
      id: "ollama:mixtral:8x7b",
      modelId: "mixtral:8x7b",
      displayName: "mixtral:8x7b (Ollama Local)",
      sizeBytes: 26 * 1024 ** 3,
      vramEstimateGb: 26.6,
    });
    const geminiFree = makeModel({
      id: "google:gemini-2.5-flash",
      modelId: "gemini-2.5-flash",
      displayName: "Gemini 2.5 Flash (Free Tier)",
      provider: "google",
      locality: "cloud",
      tier: "free-cloud",
      privacy: "cloud-provider",
      supportsVision: true,
      capabilities: ["text", "vision", "coding", "reasoning", "streaming"],
    });
    const paidGpt = makeModel({
      id: "openai:gpt-4o-mini",
      modelId: "gpt-4o-mini",
      displayName: "GPT-4o mini (OpenAI Paid)",
      provider: "openai",
      locality: "cloud",
      tier: "paid",
      privacy: "cloud-provider",
      available: false,
      availabilityStatus: "requires-paid-opt-in",
    });

    const plan = planOrchestration({
      prompt: "Write a TypeScript binary search function with edge case handling",
      hasImages: false,
      policy: DEFAULT_ROUTING_POLICY,
      catalog: buildCatalog([oversizedLocal, geminiFree, qwen7b, paidGpt]),
      discoveryOptions: { adapters: fakeAdapters() },
    });

    expect(plan.kind).toBe("model-execution");
    if (plan.kind === "model-execution") {
      expect(plan.candidates[0]?.descriptor.id).toBe("ollama:qwen2.5:7b");
      expect(plan.candidates.some((c) => c.descriptor.id === "google:gemini-2.5-flash")).toBe(true);
      expect(plan.candidates.some((c) => c.descriptor.tier === "paid")).toBe(false);
    }
  });

  it("enforces vision capability when images are attached", () => {
    const textOnly = makeModel({
      id: "ollama:qwen2.5:7b",
      modelId: "qwen2.5:7b",
      supportsVision: false,
    });
    const visionLocal = makeModel({
      id: "ollama:qwen2.5vl:3b",
      modelId: "qwen2.5vl:3b",
      displayName: "qwen2.5vl:3b (Ollama Local)",
      supportsVision: true,
      capabilities: ["text", "vision", "streaming"],
      sizeBytes: 3.2 * 1024 ** 3,
    });

    const plan = planOrchestration({
      prompt: "What does this screenshot show?",
      hasImages: true,
      policy: DEFAULT_ROUTING_POLICY,
      catalog: buildCatalog([textOnly, visionLocal]),
      discoveryOptions: { adapters: fakeAdapters() },
    });

    expect(plan.kind).toBe("model-execution");
    if (plan.kind === "model-execution") {
      expect(plan.candidates).toHaveLength(1);
      expect(plan.candidates[0]?.descriptor.id).toBe("ollama:qwen2.5vl:3b");
    }

    const rejectedNonVisionManual = planOrchestration({
      prompt: "Describe image",
      hasImages: true,
      policy: { ...DEFAULT_ROUTING_POLICY, preferredModelId: "ollama:qwen2.5:7b" },
      catalog: buildCatalog([textOnly, visionLocal]),
      discoveryOptions: { adapters: fakeAdapters() },
    });
    expect(rejectedNonVisionManual.kind).toBe("rejected");
    if (rejectedNonVisionManual.kind === "rejected") {
      expect(rejectedNonVisionManual.status).toBe(400);
    }
  });

  it("blocks cloud fallback when localOnly is active and blocks paid models unless explicitly opted in", () => {
    const geminiFree = makeModel({
      id: "google:gemini-2.5-flash",
      modelId: "gemini-2.5-flash",
      provider: "google",
      locality: "cloud",
      tier: "free-cloud",
      privacy: "cloud-provider",
      available: true,
    });
    const paidGpt = makeModel({
      id: "openai:gpt-4o-mini",
      modelId: "gpt-4o-mini",
      displayName: "GPT-4o mini",
      provider: "openai",
      locality: "cloud",
      tier: "paid",
      privacy: "cloud-provider",
      available: true,
    });

    // localOnly blocks cloud fallback
    const localOnlyNoOllama = planOrchestration({
      prompt: "Summarize this architecture",
      hasImages: false,
      policy: { ...DEFAULT_ROUTING_POLICY, localOnly: true },
      catalog: buildCatalog([geminiFree]),
      discoveryOptions: { adapters: fakeAdapters() },
    });
    expect(localOnlyNoOllama.kind).toBe("rejected");
    if (localOnlyNoOllama.kind === "rejected") {
      expect(localOnlyNoOllama.status).toBe(503);
      expect(localOnlyNoOllama.reason).toContain("Local-only privacy mode");
    }

    // Manual cloud selection blocked under localOnly
    const manualCloudUnderPrivacy = planOrchestration({
      prompt: "Hello",
      hasImages: false,
      policy: {
        ...DEFAULT_ROUTING_POLICY,
        localOnly: true,
        preferredModelId: "google:gemini-2.5-flash",
      },
      catalog: buildCatalog([geminiFree]),
      discoveryOptions: { adapters: fakeAdapters() },
    });
    expect(manualCloudUnderPrivacy.kind).toBe("rejected");
    if (manualCloudUnderPrivacy.kind === "rejected") {
      expect(manualCloudUnderPrivacy.status).toBe(403);
    }

    // Paid manual selection blocked when allowPaidModels is false
    const manualPaidBlocked = planOrchestration({
      prompt: "Hello",
      hasImages: false,
      policy: { ...DEFAULT_ROUTING_POLICY, preferredModelId: "openai:gpt-4o-mini" },
      catalog: buildCatalog([paidGpt]),
      discoveryOptions: { adapters: fakeAdapters() },
    });
    expect(manualPaidBlocked.kind).toBe("rejected");
    if (manualPaidBlocked.kind === "rejected") {
      expect(manualPaidBlocked.status).toBe(403);
    }

    // Paid manual selection succeeds when allowPaidModels is explicitly true
    const manualPaidAllowed = planOrchestration({
      prompt: "Hello",
      hasImages: false,
      policy: {
        ...DEFAULT_ROUTING_POLICY,
        allowPaidModels: true,
        preferredModelId: "openai:gpt-4o-mini",
      },
      catalog: buildCatalog([paidGpt]),
      discoveryOptions: { adapters: fakeAdapters() },
    });
    expect(manualPaidAllowed.kind).toBe("model-execution");
    if (manualPaidAllowed.kind === "model-execution") {
      expect(manualPaidAllowed.candidates[0]?.descriptor.id).toBe("openai:gpt-4o-mini");
    }

    // Unavailable manual selection is rejected cleanly with 503
    const unavailableGemini = makeModel({
      id: "google:gemini-2.5-flash",
      modelId: "gemini-2.5-flash",
      displayName: "Gemini 2.5 Flash (Free Tier)",
      provider: "google",
      locality: "cloud",
      tier: "free-cloud",
      available: false,
      availabilityStatus: "unavailable",
      availabilityReason: "GEMINI_API_KEY not configured on server.",
    });
    const manualUnavailable = planOrchestration({
      prompt: "Hello",
      hasImages: false,
      policy: { ...DEFAULT_ROUTING_POLICY, preferredModelId: "google:gemini-2.5-flash" },
      catalog: buildCatalog([unavailableGemini]),
      discoveryOptions: { adapters: fakeAdapters() },
    });
    expect(manualUnavailable.kind).toBe("rejected");
    if (manualUnavailable.kind === "rejected") {
      expect(manualUnavailable.status).toBe(503);
      expect(manualUnavailable.reason).toContain("unavailable");
    }
  });

  it("uses historical performance hints without ignoring free-first rules", () => {
    const modelA = makeModel({
      id: "ollama:model-a",
      modelId: "model-a",
      displayName: "Model A",
      sizeBytes: 3.0 * 1024 ** 3,
    });
    const modelB = makeModel({
      id: "ollama:model-b",
      modelId: "model-b",
      displayName: "Model B",
      sizeBytes: 3.0 * 1024 ** 3,
    });

    const plan = planOrchestration({
      prompt: "Explain closure semantics",
      hasImages: false,
      policy: DEFAULT_ROUTING_POLICY,
      catalog: buildCatalog([modelA, modelB]),
      discoveryOptions: { adapters: fakeAdapters() },
      historicalStats: [
        { modelId: "model-a", avgLatencyMs: 6500, sampleCount: 4 },
        { modelId: "model-b", avgLatencyMs: 420, sampleCount: 4 },
      ],
    });

    expect(plan.kind).toBe("model-execution");
    if (plan.kind === "model-execution") {
      expect(plan.candidates[0]?.descriptor.id).toBe("ollama:model-b");
    }
  });

  it("handles controlled bounded fallback and halts immediately on non-retryable errors", async () => {
    const localModel = makeModel({ id: "ollama:qwen2.5:7b", modelId: "qwen2.5:7b" });
    const cloudModel = makeModel({
      id: "google:gemini-2.5-flash",
      modelId: "gemini-2.5-flash",
      provider: "google",
      locality: "cloud",
      tier: "free-cloud",
    });

    const adapters = fakeAdapters();
    const candidates = [localModel, cloudModel].map((descriptor) => ({
      descriptor,
      score: 50,
      reason: "test",
      resourceNote: "ok",
      createLanguageModel: () =>
        adapters[0]!.createLanguageModel(descriptor, {
          localOnly: false,
          allowPaidModels: false,
          fetchImpl: fetch,
          env: {},
        })!,
    }));

    const executeFallback = vi.fn(async (candidate: { descriptor: ModelDescriptor }) => {
      if (candidate.descriptor.id === "ollama:qwen2.5:7b") {
        throw new Error("connect ECONNREFUSED 127.0.0.1:11434");
      }
      return "Recovered via free cloud";
    });

    const fallbackResult = await runWithControlledFallback({
      candidates,
      maxAttempts: 3,
      executeCandidate: executeFallback,
    });

    expect(fallbackResult.ok).toBe(true);
    if (fallbackResult.ok) {
      expect(fallbackResult.result).toBe("Recovered via free cloud");
      expect(fallbackResult.selectedCandidate.descriptor.id).toBe("google:gemini-2.5-flash");
      expect(fallbackResult.attempts).toHaveLength(1);
    }

    const nonRetryable = await runWithControlledFallback({
      candidates,
      executeCandidate: async () => {
        throw { statusCode: 400, message: "Context length exceeded" };
      },
    });
    expect(nonRetryable.ok).toBe(false);
    expect(nonRetryable.attempts).toHaveLength(1);
  });
});
