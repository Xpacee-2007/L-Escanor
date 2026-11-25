import { describe, expect, it } from "vitest";
import { validateMemories } from "../lib/l-escanor-chat.server";

describe("validateMemories", () => {
  it("accepts valid memory entries", () => {
    const result = validateMemories([
      { content: "My project is L-Escanor", category: "project" },
    ]);

    expect(result).toHaveLength(1);
    expect(result[0]?.content).toBe("My project is L-Escanor");
  });

  it("rejects invalid categories and empty content", () => {
    const result = validateMemories([
      { content: "Valid memory", category: "project" },
      { content: "Invalid category", category: "unknown" },
      { content: "   ", category: "fact" },
    ]);

    expect(result).toHaveLength(1);
  });

  it("limits the result to five input entries", () => {
    const memories = Array.from({ length: 7 }, (_, index) => ({
      content: `Memory ${index}`,
      category: "fact",
    }));

    expect(validateMemories(memories)).toHaveLength(5);
  });

  it("rejects individual memories over 1000 characters", () => {
    const result = validateMemories([
      { content: "A".repeat(1001), category: "fact" },
    ]);

    expect(result).toEqual([]);
  });

  it("enforces the combined 1200-character limit", () => {
    const result = validateMemories([
      { content: "A".repeat(1000), category: "project" },
      { content: "B".repeat(300), category: "fact" },
      { content: "C".repeat(100), category: "preference" },
    ]);

    expect(result).toHaveLength(2);
    expect(result[0]?.content.length).toBe(1000);
    expect(result[1]?.content.length).toBe(100);
  });

  it("returns an empty array for invalid input", () => {
    expect(validateMemories(null)).toEqual([]);
    expect(validateMemories("invalid")).toEqual([]);
  });
});
