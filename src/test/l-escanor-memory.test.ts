
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addMemory,
  deleteMemory,
  readMemories,
  retrieveMemories,
  updateMemory,
  writeMemories,
  estimateMemoryTokens,
  retrieveMemoriesWithinBudget,
} from "../lib/l-escanor-memory";

describe("L-Escanor memory", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(
  "00000000-0000-4000-8000-000000000001",
);
  });

  it("starts with an empty memory store", () => {
    expect(readMemories()).toEqual([]);
  });

  it("adds and persists a memory", () => {
    const memory = addMemory("L-Escanor uses Ollama", "project");

    expect(memory?.content).toBe("L-Escanor uses Ollama");
    expect(readMemories()).toHaveLength(1);
  });

  it("rejects empty or excessively long memories", () => {
    expect(addMemory("   ")).toBeNull();
    expect(addMemory("a".repeat(1001))).toBeNull();
    expect(readMemories()).toHaveLength(0);
  });

    it("prioritizes project memories when relevance is equal", () => {
    addMemory("Ollama local runtime", "other");
    addMemory("Ollama inference engine", "project");

    const results = retrieveMemories("Ollama");

    expect(results[0]?.category).toBe("project");
  });

  it("updates an existing memory", () => {
    const memory = addMemory("Uses Ollama", "project");
    expect(memory).not.toBeNull();

    const updated = updateMemory(memory!.id, {
      content: "Uses Ollama with Qwen",
    });

    expect(updated?.content).toBe("Uses Ollama with Qwen");
    expect(readMemories()[0]?.content).toBe("Uses Ollama with Qwen");
  });

  it("deletes a memory", () => {
    const memory = addMemory("Temporary memory");

    expect(deleteMemory(memory!.id)).toBe(true);
    expect(readMemories()).toHaveLength(0);
  });

  it("retrieves relevant memories by keyword", () => {
    addMemory("L-Escanor uses Ollama and Qwen", "project");
    addMemory("The interface uses React", "project");

    const results = retrieveMemories("Tell me about Ollama");

    expect(results).toHaveLength(1);
    expect(results[0]?.content).toContain("Ollama");
  });

  it("respects the retrieval limit", () => {
    addMemory("Ollama local model");
    addMemory("Ollama inference runtime");

    expect(retrieveMemories("Ollama", 1)).toHaveLength(1);
  });

  it("handles empty retrieval queries", () => {
    expect(retrieveMemories("")).toEqual([]);
  });

  it("rejects invalid updates", () => {
    const memory = addMemory("Original memory");

    expect(
      updateMemory(memory!.id, { content: "   " }),
    ).toBeNull();

    expect(readMemories()[0]?.content).toBe("Original memory");
  });

  it("writes and reads valid memories", () => {
    const memory = addMemory("Persistent memory");
    expect(memory).not.toBeNull();

    expect(writeMemories([memory!])).toBe(true);
    expect(readMemories()).toHaveLength(1);
  });
  it("ranks memories with more exact keyword matches higher", () => {
    addMemory("L-Escanor uses Ollama with Qwen", "project");
    addMemory("Ollama is a local inference runtime", "fact");

    const results = retrieveMemories("Ollama Qwen");

    expect(results[0]?.content).toBe(
      "L-Escanor uses Ollama with Qwen",
    );
  });

  it("supports partial keyword matches", () => {
    addMemory("The application uses React", "project");

    const results = retrieveMemories("React framework");

    expect(results).toHaveLength(1);
    expect(results[0]?.content).toContain("React");
  });

  it("prioritizes project memories when relevance is equal", () => {
    addMemory("Ollama local runtime", "other");
    addMemory("Ollama local runtime", "project");

    // Exact duplicate content is intentionally suppressed.
    // Use different content with equal matching relevance instead.
    const memories = readMemories();

    expect(memories).toHaveLength(1);
  });

  it("returns no memories for irrelevant queries", () => {
    addMemory("L-Escanor uses Ollama", "project");

    expect(retrieveMemories("cooking recipes")).toEqual([]);
  });

  it("returns no results when the limit is zero", () => {
    addMemory("Ollama local runtime", "project");

    expect(retrieveMemories("Ollama", 0)).toEqual([]);
  });
  it("estimates memory tokens approximately", () => {
    expect(estimateMemoryTokens("12345678")).toBe(2);
  });

  it("keeps retrieved memories within the token budget", () => {
    addMemory("Ollama", "project");
    addMemory("Ollama uses Qwen 2.5 7B", "project");

    const results = retrieveMemoriesWithinBudget("Ollama", 2, 5);

    expect(results).toHaveLength(1);
    expect(results[0]?.content).toBe("Ollama");
  });

  it("respects the maximum memory count", () => {
    addMemory("Ollama local runtime", "project");
    addMemory("Ollama uses Qwen", "fact");
    addMemory("Ollama inference engine", "other");

    const results = retrieveMemoriesWithinBudget("Ollama", 300, 2);

    expect(results.length).toBeLessThanOrEqual(2);
  });

  it("returns no memories when the token budget is zero", () => {
    addMemory("Ollama local runtime", "project");

    expect(retrieveMemoriesWithinBudget("Ollama", 0)).toEqual([]);
  });
});
