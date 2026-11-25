
import { z } from "zod";
import { classifyTask } from "./l-escanor-policy";
import { resolveLocally } from "./l-escanor-router";

// ==========================================
// L-ESCANOR PHASE 3.1
// CENTRAL TOOL REGISTRY
// ==========================================

export type ToolDefinition<TSchema extends z.ZodTypeAny> = {
  name: string;
  description: string;
  inputSchema: TSchema;
  execute: (input: z.infer<TSchema>) => string | Promise<string>;
};

type RegisteredTool = {
  name: string;
  description: string;
  inputSchema: z.ZodTypeAny;
  execute: (input: unknown) => string | Promise<string>;
};

export type ToolExecutionResult =
  | {
      success: true;
      tool: string;
      output: string;
      latencyMs: number;
    }
  | {
      success: false;
      tool: string;
      error: string;
      latencyMs: number;
    };

// Central registry
const toolRegistry = new Map<string, RegisteredTool>();

// ==========================================
// REGISTER A TOOL
// ==========================================

export function registerTool<TSchema extends z.ZodTypeAny>(
  definition: ToolDefinition<TSchema>,
): void {
  if (toolRegistry.has(definition.name)) {
    throw new Error(`Tool already registered: ${definition.name}`);
  }

  toolRegistry.set(definition.name, {
    name: definition.name,
    description: definition.description,
    inputSchema: definition.inputSchema,
    execute: (input: unknown) =>
      definition.execute(definition.inputSchema.parse(input)),
  });
}

// ==========================================
// LIST AVAILABLE TOOLS
// ==========================================

export function listTools() {
  return Array.from(toolRegistry.values()).map((tool) => ({
    name: tool.name,
    description: tool.description,
  }));
}

// ==========================================
// CHECK IF TOOL EXISTS
// ==========================================

export function hasTool(name: string): boolean {
  return toolRegistry.has(name);
}

// ==========================================
// EXECUTE A REGISTERED TOOL
// ==========================================

export async function executeTool(
  name: string,
  input: unknown,
): Promise<ToolExecutionResult> {
  const started = Date.now();
  const tool = toolRegistry.get(name);

  if (!tool) {
    return {
      success: false,
      tool: name,
      error: "Tool not found in registry.",
      latencyMs: Date.now() - started,
    };
  }

  try {
    const output = await tool.execute(input);

    return {
      success: true,
      tool: name,
      output,
      latencyMs: Date.now() - started,
    };
  } catch (error) {
    return {
      success: false,
      tool: name,
      error:
        error instanceof Error
          ? error.message
          : "Unknown tool execution error.",
      latencyMs: Date.now() - started,
    };
  }
}

// ==========================================
// BUILT-IN TOOL 1: CALCULATOR
// ==========================================

registerTool({
  name: "calculator",
  description: "Performs safe deterministic arithmetic calculations.",

  inputSchema: z.object({
    expression: z.string().trim().min(1).max(200),
  }).strict(),

  execute: ({ expression }) => {
    if (classifyTask(expression) !== "arithmetic") {
      throw new Error("Invalid arithmetic task.");
    }

    const result = resolveLocally(expression);

    if (!result) {
      throw new Error("Unable to evaluate this expression.");
    }

    return result.text;
  },
});

// ==========================================
// BUILT-IN TOOL 2: UNIT CONVERTER
// ==========================================

registerTool({
  name: "unit_converter",
  description: "Converts supported units of length and mass.",

  inputSchema: z.object({
    request: z.string().trim().min(1).max(200),
  }).strict(),

  execute: ({ request }) => {
    if (classifyTask(request) !== "unit-conversion") {
      throw new Error("Invalid unit conversion task.");
    }

    const result = resolveLocally(request);

    if (!result) {
      throw new Error("Unsupported or invalid unit conversion.");
    }

    return result.text;
  },
});

// ==========================================
// BUILT-IN TOOL 3: TEXT ANALYZER
// ==========================================

registerTool({
  name: "text_analyzer",
  description: "Analyzes text length, words, characters and lines.",

  inputSchema: z.object({
    text: z.string().min(1).max(10000),
  }).strict(),

  execute: ({ text }) => {
    const words = text.trim().split(/\s+/).filter(Boolean);
    const characters = Array.from(text).length;
    const lines = text.split(/\r\n|\r|\n/).length;

    return [
      "Text Analysis Results",
      `Words: ${words.length}`,
      `Characters: ${characters}`,
      `Characters without spaces: ${Array.from(text.replace(/\s/g, "")).length}`,
      `Lines: ${lines}`,
    ].join("\n");
  },
});
