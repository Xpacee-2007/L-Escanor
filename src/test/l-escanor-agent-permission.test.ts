
import { afterEach, describe, expect, it } from "vitest";
import { executeAgentRequest } from "../lib/l-escanor-agent-executor";
import { setToolPermission } from "../lib/l-escanor-permissions";

afterEach(() => {
  setToolPermission("calculator", "allowed");
});

describe("Agent Permission Integration", () => {
  it("executes a permitted calculator request", async () => {
    const result = await executeAgentRequest("10 + 20");

    expect(result.success).toBe(true);
    expect(result.output).toContain("30");
  });

  it("blocks a tool when permission is denied", async () => {
    setToolPermission("calculator", "denied");

    const result = await executeAgentRequest("10 + 20");

    expect(result.success).toBe(false);
    expect(result.tool).toBe("calculator");
    expect(result.reason).toContain("blocked");
  });

  it("requires approval when configured", async () => {
    setToolPermission("calculator", "approval-required");

    const result = await executeAgentRequest("10 + 20");

    expect(result.success).toBe(false);
    expect(result.reason).toContain("approval");
  });

  it("executes after explicit programmatic approval", async () => {
    setToolPermission("calculator", "approval-required");

    const result = await executeAgentRequest("10 + 20", true);

    expect(result.success).toBe(true);
    expect(result.output).toContain("30");
  });
});
