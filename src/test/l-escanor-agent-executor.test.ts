import { describe, expect, it, afterEach } from "vitest";
import { executeAgentRequest } from "../lib/l-escanor-agent-executor";
import { setToolPermission } from "../lib/l-escanor-permissions";

afterEach(() => {
  setToolPermission("text_analyzer", "approval-required");
});

describe("L-Escanor Agent Executor", () => {
  it("executes calculator requests", async () => {
    const result = await executeAgentRequest("25 * 4");

    expect(result.success).toBe(true);
    expect(result.tool).toBe("calculator");
    expect(result.output).toContain("100");
  });

  it("executes unit conversion requests", async () => {
    const result = await executeAgentRequest("convert 5 km to m");

    expect(result.success).toBe(true);
    expect(result.tool).toBe("unit_converter");
    expect(result.output).toContain("5,000 m");
  });

  it("executes text analysis requests when permitted", async () => {
    setToolPermission("text_analyzer", "allowed");

    const result = await executeAgentRequest(
      "Analyze text: Hello World",
    );

    expect(result.success).toBe(true);
    expect(result.tool).toBe("text_analyzer");
    expect(result.output).toContain("Words: 2");
  });

  it("does not execute unsupported requests", async () => {
    const result = await executeAgentRequest(
      "Explain artificial intelligence",
    );

    expect(result.success).toBe(false);
    expect(result.tool).toBeNull();
  });

  it("returns execution latency", async () => {
    const result = await executeAgentRequest("10 + 20");

    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("rejects empty requests safely", async () => {
    const result = await executeAgentRequest("");

    expect(result.success).toBe(false);
    expect(result.tool).toBeNull();
  });
});