import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: { children: React.ReactNode; to?: string }) => (
    <a href={props.to ?? "#"}>{children}</a>
  ),
  useNavigate: () => vi.fn(),
}));

import {
  analyzePromptCostAndSuggestions,
  calculateApiTokenCost,
  formatUsd,
} from "@/lib/l-escanor-cost";
import { LEscanorChat } from "@/components/l-escanor-chat";

describe("calculateApiTokenCost", () => {
  it("computes exact token costs from user-supplied rates per million tokens", () => {
    const cost = calculateApiTokenCost({
      inputTokens: 1_500,
      outputTokens: 500,
      inputRatePerMillion: 2.0,
      outputRatePerMillion: 8.0,
    });

    expect(cost.inputCostUsd).toBeCloseTo(0.003, 8);
    expect(cost.outputCostUsd).toBeCloseTo(0.004, 8);
    expect(cost.totalCostUsd).toBeCloseTo(0.007, 8);
  });

  it("handles zero, negative, and NaN inputs safely", () => {
    const cost = calculateApiTokenCost({
      inputTokens: -100,
      outputTokens: Number.NaN,
      inputRatePerMillion: 5,
      outputRatePerMillion: -2,
    });

    expect(cost.inputCostUsd).toBe(0);
    expect(cost.outputCostUsd).toBe(0);
    expect(cost.totalCostUsd).toBe(0);
  });

  it("formats small USD amounts without misleading zero rounding", () => {
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(0.000045)).toBe("$0.000045");
    expect(formatUsd(0.0035)).toBe("$0.0035");
    expect(formatUsd(0.25)).toBe("$0.25");
  });
});

describe("analyzePromptCostAndSuggestions", () => {
  it("identifies deterministic zero-token routes accurately", () => {
    const analysis = analyzePromptCostAndSuggestions({
      prompt: "Convert 12 km to meters",
      inputRatePerMillion: 3,
      outputRatePerMillion: 15,
    });

    expect(analysis.routeTarget).toBe("deterministic");
    expect(analysis.estimatedOutputTokens).toEqual({ min: 0, max: 0 });
    expect(analysis.suggestions[0]?.id).toBe("deterministic");
  });

  it("suggests trimming conversational filler and computes accurate trimmed token delta", () => {
    const analysis = analyzePromptCostAndSuggestions({
      prompt: "Hi L-Escanor, could you please explain how HTTP caching works?",
      inputRatePerMillion: 2.5,
      outputRatePerMillion: 10,
    });

    expect(analysis.routeTarget).toBe("local-llm");
    expect(analysis.trimmedPrompt).toBe("Explain how HTTP caching works?");
    expect(analysis.trimmedTokenDelta).toBeGreaterThan(0);
    expect(analysis.suggestions.some((item) => item.id === "trim-filler")).toBe(true);
    expect(analysis.estimatedCostMax.totalCostUsd).toBeGreaterThan(
      analysis.estimatedCostMin.totalCostUsd,
    );
  });

  it("accounts for prior thread history tokens and flags large context", () => {
    const history = Array.from({ length: 6 }, (_, index) => ({
      id: `msg-${index}`,
      role: (index % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      parts: [{ type: "text" as const, text: "a".repeat(320) }],
    }));

    const analysis = analyzePromptCostAndSuggestions({
      prompt: "Summarize next steps",
      historyMessages: history,
    });

    expect(analysis.historyInputTokens).toBe(480);
    expect(analysis.totalEstimatedInputTokens).toBe(analysis.promptInputTokens + 480);
    expect(analysis.suggestions.some((item) => item.id === "history-context")).toBe(true);
  });
});

describe("Cost Advisor UI integration", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
    if (typeof window.ResizeObserver === "undefined") {
      vi.stubGlobal(
        "ResizeObserver",
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      );
    }
  });

  it("calculates scenario API costs from user-entered rates and applies filler trimming", async () => {
    render(<LEscanorChat threadId="test-thread-cost" />);

    const chatInput = await screen.findByPlaceholderText("Address L-Escanor...");
    fireEvent.change(chatInput, {
      target: { value: "Please could you explain binary trees?" },
    });

    fireEvent.click(screen.getByRole("button", { name: /cost advisor/i }));

    const advisorRegion = screen.getByLabelText("API Cost Suggestion");
    expect(within(advisorRegion).getByText(/Local Qwen 2.5 7B/i)).toBeInTheDocument();

    fireEvent.change(within(advisorRegion).getByLabelText(/Input rate/i), {
      target: { value: "2.0" },
    });
    fireEvent.change(within(advisorRegion).getByLabelText(/Output rate/i), {
      target: { value: "10.0" },
    });

    expect(within(advisorRegion).getByText(/\$0\.00\d+/)).toBeInTheDocument();

    fireEvent.click(within(advisorRegion).getByRole("button", { name: /trim filler/i }));
    expect((chatInput as HTMLTextAreaElement).value).toBe("Explain binary trees?");
  });
});
