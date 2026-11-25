
import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  executeTool,
  hasTool,
  listTools,
  registerTool,
} from "../lib/l-escanor-tools";

describe("L-Escanor Tool Registry", () => {
  it("registers all three built-in tools", () => {
    expect(hasTool("calculator")).toBe(true);
    expect(hasTool("unit_converter")).toBe(true);
    expect(hasTool("text_analyzer")).toBe(true);
  });

  it("lists registered tools", () => {
    const tools = listTools();
    const names = tools.map((tool) => tool.name);

    expect(names).toContain("calculator");
    expect(names).toContain("unit_converter");
    expect(names).toContain("text_analyzer");
  });

  it("executes calculator successfully", async () => {
    const result = await executeTool("calculator", {
      expression: "12 * 5",
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.output).toContain("60");
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    }
  });

  it("executes unit conversion successfully", async () => {
    const result = await executeTool("unit_converter", {
      request: "convert 2 km to m",
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.output).toContain("2,000 m");
    }
  });

  it("executes text analyzer successfully", async () => {
    const result = await executeTool("text_analyzer", {
      text: "Hello L-Escanor",
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.output).toContain("Words: 2");
      expect(result.output).toContain("Characters: 15");
    }
  });

  it("rejects invalid calculator input", async () => {
    const result = await executeTool("calculator", {
      expression: "delete all files",
    });

    expect(result.success).toBe(false);
  });

  it("rejects incompatible unit conversion", async () => {
    const result = await executeTool("unit_converter", {
      request: "convert 5 km to kg",
    });

    expect(result.success).toBe(false);
  });

  it("rejects invalid input schema", async () => {
    const result = await executeTool("calculator", {
      expression: 123,
    });

    expect(result.success).toBe(false);
  });

  it("handles unknown tools safely", async () => {
    const result = await executeTool("unknown_tool", {});

    expect(result.success).toBe(false);

    if (!result.success) {
      expect(result.error).toContain("not found");
    }
  });

  it("rejects duplicate tool registration", () => {
    expect(() =>
      registerTool({
        name: "calculator",
        description: "Duplicate calculator",
        inputSchema: z.object({
          value: z.string(),
        }),
        execute: ({ value }) => value,
      }),
    ).toThrow("Tool already registered");
  });
});
