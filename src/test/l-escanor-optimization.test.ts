import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { optimizeConversationContext } from "@/lib/l-escanor-context";
import {
  calculateEfficiencyReductionPercent,
  optimizePrompt,
} from "@/lib/l-escanor-prompt-optimizer";

describe("Prompt Optimization Engine", () => {
  it("computes efficiency percentage accurately and handles zero-token inputs safely", () => {
    expect(calculateEfficiencyReductionPercent(100, 75)).toBe(25);
    expect(calculateEfficiencyReductionPercent(50, 50)).toBe(0);
    expect(calculateEfficiencyReductionPercent(0, 0)).toBeNull();
    expect(calculateEfficiencyReductionPercent(-10, 5)).toBeNull();
  });

  it("supports conservative, balanced, and efficient modes while removing redundancy safely", () => {
    const verbosePrompt = [
      "Hi L-Escanor, could you please help me to review this TypeScript code?",
      "Basically, in order to ship safely, please note that we actually need strict error handling.",
      "Do not silently drop errors.",
      "Do not silently drop errors.",
      "Make sure that you output concise bullet points.",
      "Thank you in advance!",
    ].join("\n");

    const conservative = optimizePrompt(verbosePrompt, "conservative");
    const balanced = optimizePrompt(verbosePrompt, "balanced");
    const efficient = optimizePrompt(verbosePrompt, "efficient");

    expect(conservative.measurementMethod).toBe("heuristic-char-4");
    expect(conservative.isActualMeasurement).toBe(false);
    expect(conservative.changed).toBe(true);
    expect(conservative.diagnostics.fillerRemoved).toBeGreaterThanOrEqual(2);
    expect(conservative.diagnostics.duplicateConstraintsRemoved).toBe(1);
    expect(conservative.optimizedPrompt).toContain("Do not silently drop errors.");

    // Balanced removes "in order to" and filler adverbs ("basically", "actually")
    expect(balanced.optimizedLength).toBeLessThanOrEqual(conservative.optimizedLength);
    expect(balanced.optimizedPrompt).not.toContain("in order to");

    // Efficient tightens instructional lead-ins further while preserving requirements
    expect(efficient.optimizedLength).toBeLessThanOrEqual(balanced.optimizedLength);
    expect(efficient.optimizedPrompt).toContain("ensure you output concise bullet points");
    expect(efficient.reductionPercent).not.toBeNull();
    expect(efficient.reductionPercent!).toBeGreaterThan(0);
  });

  it("never alters protected code spans, file paths, identifiers, or quoted literals", () => {
    const technicalPrompt = [
      "Please help me fix `calculateModelRequestCost` inside D:\\LEscanor\\src\\lib\\pricing.ts.",
      'Never change the exact identifier "cachedInputPricePerMillion" or rate formula.',
      "```ts\nconst rate = (input / 1_000_000) * 0.003; // in order to stay exact\n```",
    ].join("\n");

    const efficient = optimizePrompt(technicalPrompt, "efficient");
    expect(efficient.preservedTechnicalTokens).toBe(true);
    expect(efficient.optimizedPrompt).toContain("`calculateModelRequestCost`");
    expect(efficient.optimizedPrompt).toContain("D:\\LEscanor\\src\\lib\\pricing.ts");
    expect(efficient.optimizedPrompt).toContain('"cachedInputPricePerMillion"');
    expect(efficient.optimizedPrompt).toContain("// in order to stay exact");
  });

  it("flags vague prompts without inventing missing requirements", () => {
    const vague = optimizePrompt("Please fix it and make it better", "balanced");
    expect(vague.diagnostics.unclearInstructions.length).toBeGreaterThan(0);
    expect(vague.optimizedPrompt.length).toBeLessThan(vague.originalPrompt.length);
  });
});

describe("Conversation Context Optimization", () => {
  function makeMessages(count: number, charsPerMessage: number): UIMessage[] {
    return Array.from({ length: count }, (_, idx) => ({
      id: `m-${idx}`,
      role: idx % 2 === 0 ? "user" : "assistant",
      parts: [{ type: "text", text: `Message ${idx}: ${"x".repeat(charsPerMessage)}` }],
    }));
  }

  it("reports within-budget cleanly without modifying messages", () => {
    const messages = makeMessages(4, 40);
    const result = optimizeConversationContext({
      messages,
      systemPrompt: "System instruction",
      budget: { modelContextWindow: 8192 },
    });

    expect(result.report.status).toBe("within-budget");
    expect(result.messages).toHaveLength(4);
    expect(result.report.tokensSavedEstimate).toBe(0);
  });

  it("preserves pinned user instructions and recent turns while summarizing older segments", () => {
    const olderConstraint: UIMessage = {
      id: "m-constraint",
      role: "user",
      parts: [{ type: "text", text: "Constraint: you must never emit Python 2 syntax." }],
    };
    const repeatedNoise: UIMessage = {
      id: "m-dup-1",
      role: "assistant",
      parts: [{ type: "text", text: "Repeated filler update ".repeat(35) }],
    };
    const repeatedNoiseDup: UIMessage = {
      id: "m-dup-2",
      role: "assistant",
      parts: [{ type: "text", text: "Repeated filler update ".repeat(35) }],
    };
    const olderPadding = makeMessages(12, 1200);
    const latestTurn: UIMessage = {
      id: "m-latest",
      role: "user",
      parts: [{ type: "text", text: "Write the final parser module now." }],
    };

    const result = optimizeConversationContext({
      messages: [olderConstraint, repeatedNoise, repeatedNoiseDup, ...olderPadding, latestTurn],
      systemPrompt: "System prompt base",
      budget: { modelContextWindow: 4096, recentMessagesToPreserve: 3 },
    });

    expect(result.report.status).toBe("optimized");
    expect(result.report.deduplicatedMessagesCount).toBeGreaterThanOrEqual(1);
    expect(result.report.summarizedMessagesCount).toBeGreaterThan(0);
    expect(result.report.tokensSavedEstimate).toBeGreaterThan(0);

    const combinedText = result.messages
      .flatMap((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")))
      .join("\n");
    expect(combinedText).toContain("you must never emit Python 2 syntax");
    expect(combinedText).toContain("Write the final parser module now.");
  });

  it("explains context limitation instead of silently truncating when latest message exceeds budget", () => {
    const hugePrompt: UIMessage = {
      id: "m-huge",
      role: "user",
      parts: [{ type: "text", text: "payload ".repeat(6000) }],
    };

    const result = optimizeConversationContext({
      messages: [hugePrompt],
      systemPrompt: "System prompt",
      budget: { modelContextWindow: 2048 },
    });

    expect(result.report.status).toBe("exceeds-budget");
    expect(result.report.limitationReason).toContain(
      "exceeds the selected model's safe input budget",
    );
    expect(result.messages).toHaveLength(1);
  });
});
