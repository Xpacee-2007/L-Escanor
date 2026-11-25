
import { hasTool } from "./l-escanor-tools";

export type ToolPermission = "allowed" | "approval-required" | "denied";

const permissions = new Map<string, ToolPermission>([
  ["calculator", "allowed"],
  ["unit_converter", "allowed"],
 ["text_analyzer", "approval-required"],
]);

export type PermissionCheck = {
  allowed: boolean;
  permission: ToolPermission;
  reason: string;
};

export function getToolPermission(
  toolName: string,
): ToolPermission {
  if (!hasTool(toolName)) {
    return "denied";
  }

  return permissions.get(toolName) ?? "approval-required";
}

export function checkToolPermission(
  toolName: string,
  approved = false,
): PermissionCheck {
  if (!hasTool(toolName)) {
    return {
      allowed: false,
      permission: "denied",
      reason: "Tool is not registered.",
    };
  }

  const permission = getToolPermission(toolName);

  if (permission === "denied") {
    return {
      allowed: false,
      permission,
      reason: "This tool is blocked by the permission system.",
    };
  }

  if (permission === "approval-required" && !approved) {
    return {
      allowed: false,
      permission,
      reason: "Explicit approval is required before execution.",
    };
  }

  return {
    allowed: true,
    permission,
    reason: "Tool execution is permitted.",
  };
}

export function setToolPermission(
  toolName: string,
  permission: ToolPermission,
): boolean {
  if (!hasTool(toolName)) {
    return false;
  }

  permissions.set(toolName, permission);
  return true;
}
