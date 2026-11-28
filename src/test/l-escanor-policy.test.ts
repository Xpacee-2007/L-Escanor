import { describe, expect, it } from "vitest";
import {
  chooseRoute,
  classifyTask,
  estimateComplexity,
  estimateInputTokens,
} from "../lib/l-escanor-policy";

describe("L-Escanor routing policy", () => {
  it("keeps high-confidence arithmetic on the deterministic route", () => {
    const decision = chooseRoute("12 + 8");

    expect(decision.routingConfidence).toBeGreaterThanOrEqual(0.8);
    expect(decision.target).toBe("local-deterministic");
  });

  it("routes low-confidence conversions to the local model", () => {
    const decision = chooseRoute("Convert 5 km m");

    expect(decision.task).toBe("unit-conversion");
    expect(decision.routingConfidence).toBeLessThan(0.8);
    expect(decision.target).toBe("local-llm");
    expect(decision.reason).toContain("Low-confidence");
  });

  it("classifies coding requests", () => {
    expect(classifyTask("Debug this TypeScript function")).toBe("coding");
    expect(classifyTask("Why does my Python program crash?")).toBe("coding");
    expect(classifyTask("I have a syntax error")).toBe("coding");
    expect(classifyTask("My API throws an exception")).toBe("coding");
  });

  it("classifies writing requests", () => {
    expect(classifyTask("Write an email to my professor")).toBe("writing");
  });

  it("classifies reasoning requests", () => {
    expect(classifyTask("Compare these two approaches")).toBe("reasoning");
    expect(classifyTask("Explain why this algorithm fails")).toBe("reasoning");
    expect(classifyTask("Analyze the impact of this architecture")).toBe("reasoning");
    expect(classifyTask("Explain neural networks")).toBe("general");
  });

  it("routes arithmetic to the deterministic candidate", () => {
    expect(chooseRoute("12 + 8").target).toBe("local-deterministic");
  });

  it("routes general chat to the local model", () => {
    expect(chooseRoute("Explain how neural networks learn").target).toBe("local-llm");
  });
});

describe("L-Escanor routing explanations", () => {
  it("identifies unit conversion tasks", () => {
    expect(classifyTask("Convert 5 km to m")).toBe("unit-conversion");
  });

  it("explains deterministic route selection", () => {
    const decision = chooseRoute("12 + 8");

    expect(decision.task).toBe("arithmetic");
    expect(decision.target).toBe("local-deterministic");
    expect(decision.reason).toContain("deterministic");
  });

  it("explains local model route selection", () => {
    const decision = chooseRoute("Explain neural networks");

    expect(decision.task).toBe("general");
    expect(decision.target).toBe("local-llm");
    expect(decision.reason).toContain("language-model");
  });
});

describe("L-Escanor Phase 2 estimation", () => {
  it("estimates input tokens from prompt length", () => {
    expect(estimateInputTokens("12345678")).toBe(2);
    expect(estimateInputTokens("")).toBe(0);
  });

  it("estimates low complexity for a short arithmetic prompt", () => {
    expect(estimateComplexity("12 + 8")).toBe("low");
  });

  it("estimates medium complexity for an explanation request", () => {
    expect(estimateComplexity("Explain neural networks")).toBe("medium");
  });

  it("estimates high complexity for an in-depth request", () => {
    expect(estimateComplexity("Give an in-depth explanation")).toBe("high");
  });

  it("includes complexity and token estimate in route decisions", () => {
    const decision = chooseRoute("Explain neural networks");

    expect(decision.complexity).toBe("medium");
    expect(decision.estimatedInputTokens).toBeGreaterThan(0);
  });
  it("gives coding tasks a Qwen-specific routing reason", () => {
    const decision = chooseRoute("Debug this TypeScript function");

    expect(decision.target).toBe("local-llm");
    expect(decision.reason).toContain("Qwen");
    expect(decision.task).toBe("coding");
  });

  it("gives high-complexity reasoning an explicit routing reason", () => {
    const decision = chooseRoute(
      "Give an in-depth comparison and evaluation of these architectures",
    );

    expect(decision.target).toBe("local-llm");
    expect(decision.reason).toContain("High-complexity reasoning");
    expect(decision.complexity).toBe("high");
  });
});
