// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SystemMonitorPanel, type SystemMonitorResponse } from "@/components/system-monitor-panel";
import {
  assessLocalModelResourceFit,
  checkAvailableDiskSpaceGb,
  getHardwareSnapshot,
} from "@/lib/l-escanor-hardware.server";
import type { ModelDescriptor } from "@/lib/l-escanor-model-types";
import {
  beginActiveInference,
  getActiveInferenceCount,
} from "@/lib/l-escanor-runtime-state.server";
import { handleSystemMonitorRequest } from "@/routes/api/system-monitor";

function makeLocalModel(overrides: Partial<ModelDescriptor> = {}): ModelDescriptor {
  return {
    id: "ollama:qwen2.5:7b",
    modelId: "qwen2.5:7b",
    displayName: "qwen2.5:7b (Ollama)",
    provider: "ollama",
    locality: "local",
    tier: "free-local",
    capabilities: ["text", "coding", "streaming"],
    supportsVision: false,
    supportsToolCalling: true,
    supportsStreaming: true,
    contextWindow: 8192,
    sizeBytes: 4.7 * 1024 ** 3,
    available: true,
    availabilityStatus: "available",
    availabilityReason: "Installed locally",
    privacy: "local-only",
    costLabel: "$0.00 API fee",
    ...overrides,
  };
}

describe("System Monitor Backend & UI", () => {
  beforeEach(() => {
    if (typeof window !== "undefined" && typeof window.ResizeObserver === "undefined") {
      vi.stubGlobal(
        "ResizeObserver",
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
    }
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("collects real CPU, RAM, disk, and active inference metrics without fabricating GPU telemetry", async () => {
    const snapshot = await getHardwareSnapshot({
      skipGpuProbe: true,
      includeCpuSample: true,
    });

    expect(snapshot.cpuCores).toBeGreaterThan(0);
    expect(snapshot.systemRamTotalGb).toBeGreaterThan(0);
    expect(snapshot.systemRamUsedGb).toBeGreaterThanOrEqual(0);
    expect(snapshot.ramUsagePercent).toBeGreaterThanOrEqual(0);
    expect(snapshot.gpuTelemetryAvailable).toBe(false);
    expect(snapshot.gpuName).toBeNull();
    expect(snapshot.gpuVramTotalGb).toBeNull();
    expect(snapshot.gpuUtilizationPercent).toBeNull();
    expect(snapshot.gpuTemperatureC).toBeNull();

    const disk = await checkAvailableDiskSpaceGb();
    expect(disk === null || disk >= 0).toBe(true);

    expect(getActiveInferenceCount()).toBe(0);
    const release = beginActiveInference();
    expect(getActiveInferenceCount()).toBe(1);
    release();
    release(); // idempotent
    expect(getActiveInferenceCount()).toBe(0);
  });

  it("accounts for running models and context KV overhead in VRAM fit assessment", () => {
    const running3b = makeLocalModel({
      id: "ollama:qwen2.5vl:3b",
      modelId: "qwen2.5vl:3b",
      running: true,
      runningVramBytes: 3.4 * 1024 ** 3,
      sizeBytes: 3.0 * 1024 ** 3,
    });
    const large7b = makeLocalModel({ sizeBytes: 4.7 * 1024 ** 3 });

    const hw = {
      cpuCores: 16,
      systemRamTotalGb: 16,
      systemRamFreeGb: 7,
      gpuName: "RTX 3050 6GB",
      gpuVramTotalGb: 6,
      gpuVramUsedGb: 3.6,
      gpuVramFreeGb: 2.4,
      gpuTelemetryAvailable: true,
      telemetrySource: "nvidia-smi + node:os",
      configuredVramBudgetGb: 6,
      configuredRamBudgetGb: 16,
    };

    const fit = assessLocalModelResourceFit({
      model: large7b,
      hardware: hw,
      runningModels: [running3b],
      contextLength: 8192,
    });

    expect(fit.fitsVram).toBe(false);
    expect(fit.concurrentRisk).toBe(true);
    expect(fit.note).toContain("exceeds free VRAM");
  });

  it("serves GET /api/system-monitor and rejects POST cleanly", async () => {
    const postRes = await handleSystemMonitorRequest(
      new Request("http://localhost/api/system-monitor", { method: "POST" }),
      { skipGpuProbe: true },
    );
    expect(postRes.status).toBe(405);

    const mockFetch = vi.fn(
      async () => new Response("offline", { status: 503 }),
    ) as unknown as typeof fetch;
    const res = await handleSystemMonitorRequest(
      new Request("http://localhost/api/system-monitor"),
      { fetchImpl: mockFetch, env: {}, skipGpuProbe: true },
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as SystemMonitorResponse;
    expect(body.success).toBe(true);
    expect(body.hardware.gpuTelemetryAvailable).toBe(false);
    expect(body.runtime.ollamaReachable).toBe(false);
    expect(body.runtime.activeInferenceRequests).toBe(0);
  });

  it("renders SystemMonitorPanel honestly distinguishing unavailable GPU sensors from zero", async () => {
    const sampleResponse: SystemMonitorResponse = {
      success: true,
      timestamp: 1_764_345_600_000,
      hardware: {
        cpuCores: 16,
        cpuModel: "AMD Ryzen 7",
        cpuUtilizationPercent: 22.4,
        loadAverage: null,
        systemRamTotalGb: 16,
        systemRamUsedGb: 9.2,
        systemRamFreeGb: 6.8,
        ramUsagePercent: 57.5,
        processMemoryRssMb: 185,
        processHeapUsedMb: 92,
        gpuName: null,
        gpuVramTotalGb: null,
        gpuVramUsedGb: null,
        gpuVramFreeGb: null,
        gpuUtilizationPercent: null,
        gpuTemperatureC: null,
        gpuPowerWatts: null,
        gpuTelemetryAvailable: false,
        telemetrySource: "node:os (GPU telemetry unavailable)",
        configuredVramBudgetGb: 6,
        configuredRamBudgetGb: 16,
      },
      runtime: {
        ollamaReachable: true,
        ollamaBaseUrl: "http://127.0.0.1:11434",
        ollamaVersion: "0.6.5",
        installedModelsCount: 2,
        runningModels: [
          {
            id: "ollama:qwen2.5vl:3b",
            modelId: "qwen2.5vl:3b",
            displayName: "qwen2.5vl:3b (Ollama)",
            contextWindow: 8192,
            runningVramBytes: 3.4 * 1024 ** 3,
            vramEstimateGb: 3.8,
          },
        ],
        activeInferenceRequests: 0,
        availableDiskGb: 120.5,
      },
      providers: [
        {
          provider: "ollama",
          label: "Ollama (Local)",
          locality: "local",
          configured: true,
          reachable: true,
          statusLabel: "Online",
          detail: "2 local models discovered",
        },
      ],
    };

    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify(sampleResponse), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    render(<SystemMonitorPanel />);

    await waitFor(() => {
      expect(screen.getByText("AMD Ryzen 7")).toBeInTheDocument();
    });

    expect(screen.getByText("22.4%")).toBeInTheDocument();
    expect(screen.getByText("57.5%")).toBeInTheDocument();
    expect(screen.getAllByText("Unavailable").length).toBeGreaterThan(0);
    expect(screen.getByText("Unavailable on platform")).toBeInTheDocument();
    expect(screen.getByText(/Waiting for at least 2 real telemetry samples/i)).toBeInTheDocument();
    expect(screen.getByText("qwen2.5vl:3b (Ollama)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Refresh now/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });
});
