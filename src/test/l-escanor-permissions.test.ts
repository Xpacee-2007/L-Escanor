import { describe, expect, it, afterEach } from "vitest";
import {
  checkToolPermission,
  getToolPermission,
  setToolPermission,
} from "../lib/l-escanor-permissions";

afterEach(() => {
  setToolPermission("calculator", "allowed");
  setToolPermission("text_analyzer", "approval-required");
});

describe("L-Escanor Permission System", () => {
  it("uses the configured default permissions for built-in tools", () => {
    expect(getToolPermission("calculator")).toBe("allowed");
    expect(getToolPermission("unit_converter")).toBe("allowed");
    expect(getToolPermission("text_analyzer")).toBe("approval-required");
  });

  it("allows execution of permitted tools", () => {
    const result = checkToolPermission("calculator");

    expect(result.allowed).toBe(true);
    expect(result.permission).toBe("allowed");
  });

  it("requires approval when configured", () => {
    setToolPermission("calculator", "approval-required");

    const result = checkToolPermission("calculator");

    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("approval");
  });

  it("allows execution after approval", () => {
    setToolPermission("calculator", "approval-required");

    const result = checkToolPermission("calculator", true);

    expect(result.allowed).toBe(true);
  });

  it("blocks denied tools", () => {
    setToolPermission("calculator", "denied");

    const result = checkToolPermission("calculator", true);

    expect(result.allowed).toBe(false);
    expect(result.permission).toBe("denied");
  });

  it("rejects unregistered tools", () => {
    const result = checkToolPermission("unknown_tool");

    expect(result.allowed).toBe(false);
    expect(result.permission).toBe("denied");
  });
});
