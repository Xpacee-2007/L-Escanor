import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: { children: React.ReactNode; to?: string }) => (
    <a href={props.to ?? "#"}>{children}</a>
  ),
  useNavigate: () => vi.fn(),
}));

import { buildStructuredPrompt } from "@/lib/l-escanor-prompt-builder";
import { LEscanorChat } from "@/components/l-escanor-chat";

describe("buildStructuredPrompt", () => {
  it("returns null for empty or whitespace objective", () => {
    expect(buildStructuredPrompt({ objective: "   " })).toBeNull();
  });

  it("builds a structured prompt with selected role, format, tone, and constraints", () => {
    const result = buildStructuredPrompt({
      objective: "Explain binary search",
      role: "tutor",
      format: "step-by-step",
      tone: "concise",
      constraints: "- Include time complexity\nUse Python",
    });

    expect(result).not.toBeNull();
    expect(result?.prompt).toContain("math and science tutor");
    expect(result?.prompt).toContain("OBJECTIVE:\nExplain binary search");
    expect(result?.prompt).toContain("CONSTRAINTS:\n- Include time complexity\n- Use Python");
    expect(result?.prompt).toContain("Break the solution down into clear numbered steps.");
    expect(result?.estimatedTokens).toBeGreaterThan(0);
  });

  it("prefers customRole when provided", () => {
    const result = buildStructuredPrompt({
      objective: "Review my schema",
      role: "general",
      customRole: "a PostgreSQL performance specialist",
    });

    expect(result?.prompt).toContain("Act as a PostgreSQL performance specialist.");
  });
});

describe("Prompt Builder UI integration", () => {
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

  it("prefills from chat input, updates live preview, and applies rebuilt prompt to chat", async () => {
    render(<LEscanorChat threadId="test-thread-builder" />);

    const chatInput = await screen.findByPlaceholderText("Address L-Escanor...");
    fireEvent.change(chatInput, { target: { value: "Compare REST and GraphQL" } });

    fireEvent.click(screen.getByRole("button", { name: /prompt builder/i }));

    const builderRegion = screen.getByLabelText("Prompt Builder");
    const objectiveInput = within(builderRegion).getByLabelText("Your objective");
    expect((objectiveInput as HTMLTextAreaElement).value).toBe("Compare REST and GraphQL");

    fireEvent.change(within(builderRegion).getByLabelText("Output format"), {
      target: { value: "table" },
    });
    fireEvent.change(within(builderRegion).getByLabelText(/Constraints/i), {
      target: { value: "Keep concise" },
    });

    expect(within(builderRegion).getByText(/Structured preview/i)).toBeInTheDocument();
    expect(within(builderRegion).getByText(/Markdown table/i)).toBeInTheDocument();

    fireEvent.click(within(builderRegion).getByRole("button", { name: /build prompt/i }));

    expect((chatInput as HTMLTextAreaElement).value).toContain("Compare REST and GraphQL");
    expect((chatInput as HTMLTextAreaElement).value).toContain("Keep concise");
  });

  it("hands off a built prompt to Prompt Rechecker", async () => {
    render(<LEscanorChat threadId="test-thread-builder-recheck" />);

    await screen.findByPlaceholderText("Address L-Escanor...");
    fireEvent.click(screen.getByRole("button", { name: /prompt builder/i }));

    const builderRegion = screen.getByLabelText("Prompt Builder");
    fireEvent.change(within(builderRegion).getByLabelText("Your objective"), {
      target: { value: "Design a study schedule" },
    });

    fireEvent.click(within(builderRegion).getByRole("button", { name: /recheck prompt/i }));

    const recheckerRegion = screen.getByLabelText("Prompt Rechecker");
    const recheckInput = within(recheckerRegion).getByLabelText("Prompt to recheck");
    expect((recheckInput as HTMLTextAreaElement).value).toContain("Design a study schedule");
  });
});
