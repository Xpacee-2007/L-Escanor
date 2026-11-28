import type { RoutingPolicyConfig } from "./l-escanor-model-types";

const POLICY_STORAGE_KEY = "l-escanor-policy-v1";

export const DEFAULT_CLIENT_POLICY: RoutingPolicyConfig = {
  allowPaidModels: false,
  preferLocalModels: true,
  allowFreeCloudModels: true,
  localOnly: false,
  preferredModelId: "auto",
};

/**
 * Reads non-secret routing & privacy preferences from browser storage.
 * Never stores API keys or credentials.
 */
export function readRoutingPolicyConfig(): RoutingPolicyConfig {
  if (typeof window === "undefined") {
    return { ...DEFAULT_CLIENT_POLICY };
  }

  try {
    const raw = JSON.parse(
      window.localStorage.getItem(POLICY_STORAGE_KEY) ?? "null",
    ) as Partial<RoutingPolicyConfig> | null;

    if (!raw || typeof raw !== "object") {
      return { ...DEFAULT_CLIENT_POLICY };
    }

    return {
      // Paid models remain strictly OFF unless explicitly enabled.
      allowPaidModels: raw.allowPaidModels === true,
      preferLocalModels: raw.preferLocalModels !== false,
      allowFreeCloudModels: raw.allowFreeCloudModels !== false,
      localOnly: raw.localOnly === true,
      preferredModelId:
        typeof raw.preferredModelId === "string" && raw.preferredModelId.trim()
          ? raw.preferredModelId.trim()
          : "auto",
    };
  } catch {
    return { ...DEFAULT_CLIENT_POLICY };
  }
}

export function writeRoutingPolicyConfig(config: RoutingPolicyConfig): boolean {
  if (typeof window === "undefined") return false;

  try {
    window.localStorage.setItem(
      POLICY_STORAGE_KEY,
      JSON.stringify({
        allowPaidModels: Boolean(config.allowPaidModels),
        preferLocalModels: Boolean(config.preferLocalModels),
        allowFreeCloudModels: Boolean(config.allowFreeCloudModels),
        localOnly: Boolean(config.localOnly),
        preferredModelId: config.preferredModelId || "auto",
      }),
    );
    return true;
  } catch {
    return false;
  }
}
