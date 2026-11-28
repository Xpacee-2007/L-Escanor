import { execFile } from "node:child_process";
import os from "node:os";
import { promisify } from "node:util";

import type { HardwareSnapshot, ModelDescriptor } from "./l-escanor-model-types";

const execFileAsync = promisify(execFile);
const GPU_QUERY_TIMEOUT_MS = 1200;

export type ResourceFitAssessment = {
  fitsVram: boolean | "unknown";
  fitsRam: boolean;
  concurrentRisk: boolean;
  penaltyScore: number;
  estimatedMemoryGb: number | null;
  note: string;
};

function parsePositiveFloat(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseFloat(raw.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function roundGb(bytes: number): number {
  return Number((bytes / (1024 * 1024 * 1024)).toFixed(2));
}

async function queryNvidiaGpu(): Promise<{
  gpuName: string;
  vramTotalGb: number;
  vramUsedGb: number;
  vramFreeGb: number;
} | null> {
  try {
    const { stdout } = await execFileAsync(
      "nvidia-smi",
      ["--query-gpu=name,memory.total,memory.used,memory.free", "--format=csv,noheader,nounits"],
      { timeout: GPU_QUERY_TIMEOUT_MS },
    );

    const firstLine = stdout.trim().split(/\r?\n/)[0];
    if (!firstLine) return null;

    const [name, totalMbRaw, usedMbRaw, freeMbRaw] = firstLine.split(",").map((s) => s.trim());
    const totalMb = Number.parseFloat(totalMbRaw ?? "");
    const usedMb = Number.parseFloat(usedMbRaw ?? "");
    const freeMb = Number.parseFloat(freeMbRaw ?? "");

    if (!name || !Number.isFinite(totalMb) || !Number.isFinite(freeMb)) {
      return null;
    }

    return {
      gpuName: name,
      vramTotalGb: Number((totalMb / 1024).toFixed(2)),
      vramUsedGb: Number.isFinite(usedMb) ? Number((usedMb / 1024).toFixed(2)) : 0,
      vramFreeGb: Number((freeMb / 1024).toFixed(2)),
    };
  } catch {
    return null;
  }
}

export type HardwareQueryOptions = {
  env?: Record<string, string | undefined>;
  skipGpuProbe?: boolean;
};

export async function getHardwareSnapshot(
  options: HardwareQueryOptions = {},
): Promise<HardwareSnapshot> {
  const env = options.env ?? (typeof process !== "undefined" ? process.env : {});
  const systemRamTotalGb = roundGb(os.totalmem());
  const systemRamFreeGb = roundGb(os.freemem());
  const cpuCores = os.cpus().length;

  const gpu = options.skipGpuProbe ? null : await queryNvidiaGpu();

  const configuredVramBudgetGb = parsePositiveFloat(
    env["ESCANOR_VRAM_BUDGET_GB"],
    gpu?.vramTotalGb ?? 6,
  );
  const configuredRamBudgetGb = parsePositiveFloat(
    env["ESCANOR_RAM_BUDGET_GB"],
    systemRamTotalGb || 16,
  );

  return {
    cpuCores,
    systemRamTotalGb,
    systemRamFreeGb,
    gpuName: gpu?.gpuName ?? null,
    gpuVramTotalGb: gpu?.vramTotalGb ?? null,
    gpuVramFreeGb: gpu?.vramFreeGb ?? null,
    gpuVramUsedGb: gpu?.vramUsedGb ?? null,
    gpuTelemetryAvailable: Boolean(gpu),
    telemetrySource: gpu ? "nvidia-smi + node:os" : "node:os (GPU telemetry unavailable)",
    configuredVramBudgetGb,
    configuredRamBudgetGb,
  };
}

/**
 * Estimates whether a local Ollama model fits current VRAM/RAM resources
 * taking into account running models, context length, and disk footprint.
 * Disk size is never treated as exact runtime VRAM usage; KV cache & runtime overhead are added.
 */
export function assessLocalModelResourceFit(options: {
  model: ModelDescriptor;
  hardware: HardwareSnapshot;
  runningModels: ModelDescriptor[];
  contextLength: number;
}): ResourceFitAssessment {
  const { model, hardware, runningModels, contextLength } = options;

  if (model.locality !== "local") {
    return {
      fitsVram: true,
      fitsRam: true,
      concurrentRisk: false,
      penaltyScore: 0,
      estimatedMemoryGb: null,
      note: "Cloud model does not consume local GPU VRAM.",
    };
  }

  const contextMultiplier = Math.max(1, contextLength / 4096);
  const kvOverheadGb = Number((0.45 * contextMultiplier).toFixed(2));
  const baseWeightGb =
    model.sizeBytes !== undefined
      ? model.sizeBytes / (1024 * 1024 * 1024)
      : model.vramEstimateGb !== undefined
        ? Math.max(0.5, model.vramEstimateGb - 0.6)
        : null;

  const estimatedMemoryGb =
    baseWeightGb !== null ? Number((baseWeightGb + kvOverheadGb).toFixed(2)) : null;

  const otherRunningModels = runningModels.filter((r) => r.id !== model.id);
  const otherRunningVramGb = otherRunningModels.reduce(
    (sum, r) => sum + (r.runningVramBytes ? r.runningVramBytes / (1024 * 1024 * 1024) : 0),
    0,
  );

  const alreadyRunning = Boolean(model.running);
  const effectiveVramBudget =
    hardware.gpuTelemetryAvailable && hardware.gpuVramFreeGb !== null
      ? alreadyRunning
        ? hardware.gpuVramFreeGb +
          (model.runningVramBytes ? model.runningVramBytes / (1024 * 1024 * 1024) : 0)
        : hardware.gpuVramFreeGb
      : Math.max(0.5, hardware.configuredVramBudgetGb - otherRunningVramGb - 0.5);

  const fitsVram: boolean | "unknown" =
    estimatedMemoryGb === null ? "unknown" : estimatedMemoryGb <= effectiveVramBudget;

  const fitsRam =
    estimatedMemoryGb === null ? true : estimatedMemoryGb <= hardware.systemRamFreeGb + 1.5;

  const concurrentRisk =
    !alreadyRunning &&
    otherRunningModels.length > 0 &&
    estimatedMemoryGb !== null &&
    estimatedMemoryGb >= hardware.configuredVramBudgetGb * 0.5;

  let penaltyScore = 0;
  if (fitsVram === false) penaltyScore += 22;
  if (concurrentRisk) penaltyScore += 10;
  if (!fitsRam) penaltyScore += 30;
  if (alreadyRunning) penaltyScore -= 8;

  const note = alreadyRunning
    ? "Currently loaded in Ollama memory."
    : estimatedMemoryGb === null
      ? "Model memory footprint unknown."
      : fitsVram === true
        ? `Estimated ~${estimatedMemoryGb} GB fits within ${hardware.gpuTelemetryAvailable ? `available GPU VRAM (${effectiveVramBudget.toFixed(1)} GB)` : `configured ${hardware.configuredVramBudgetGb} GB VRAM guardrail`}${concurrentRisk ? " (another model is loaded; may swap)" : ""}.`
        : `Estimated ~${estimatedMemoryGb} GB exceeds ${hardware.gpuTelemetryAvailable ? `free VRAM (${effectiveVramBudget.toFixed(1)} GB)` : `configured ${hardware.configuredVramBudgetGb} GB VRAM budget`}; risks RAM offload or slow generation.`;

  return {
    fitsVram,
    fitsRam,
    concurrentRisk,
    penaltyScore,
    estimatedMemoryGb,
    note,
  };
}
