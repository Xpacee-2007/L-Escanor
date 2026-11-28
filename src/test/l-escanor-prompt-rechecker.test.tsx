import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const generateTextMock = vi.fn();

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    generateText: (...args: unknown[]) => generateTextMock(...args),
  };
});

vi.mock("ai-sdk-ollama", () => ({
  ollama: vi.fn((modelId: string) => ({ modelId })),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: { children: React.ReactNode; to?: string }) => (
    <a href={props.to ?? "#"}>{children}</a>
  ),
  useNavigate: () => vi.fn(),
}));

import { handlePromptRecheck } from "@/lib/l-escanor-prompt-rechecker.server";
import { LEscanorChat } from "@/components/l-escanor-chat";

describe("handlePromptRecheck", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
  });

  it("rejects non-POST requests with 405", async () => {
    const response = await handlePromptRecheck(
      new Request("http://localhost/api/prompt-recheck", { method: "GET" }),
    );
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("POST");
  });

  it("rejects invalid JSON, null body, empty prompt, and oversized prompt", async () => {
    const badJson = await handlePromptRecheck(
      new Request("http://localhost/api/prompt-recheck", {
        method: "POST",
        body: "{bad",
      }),
    );
    expect(badJson.status).toBe(400);

    const nullBody = await handlePromptRecheck(
      new Request("http://localhost/api/prompt-recheck", {
        method: "POST",
        body: "null",
      }),
    );
    expect(nullBody.status).toBe(400);

    const emptyPrompt = await handlePromptRecheck(
      new Request("http://localhost/api/prompt-recheck", {
        method: "POST",
        body: JSON.stringify({ prompt: "   " }),
      }),
    );
    expect(emptyPrompt.status).toBe(400);

    const tooLong = await handlePromptRecheck(
      new Request("http://localhost/api/prompt-recheck", {
        method: "POST",
        body: JSON.stringify({ prompt: "a".repeat(10_001) }),
      }),
    );
    expect(tooLong.status).toBe(400);
  });

  it("returns improved prompt and token estimates when improvement is needed", async () => {
    generateTextMock.mockResolvedValue({
      output: {
        needsImprovement: true,
        issues: ["Spelling error in 'explian'", "Missing target audience"],
        improvedPrompt: "Explain quantum computing simply for a beginner.",
        needsClarification: false,
        clarificationQuestion: "",
      },
    });

    const response = await handlePromptRecheck(
      new Request("http://localhost/api/prompt-recheck", {
        method: "POST",
        body: JSON.stringify({ prompt: "explian quantm computng" }),
      }),
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.needsImprovement).toBe(true);
    expect(data.improvedPrompt).toBe("Explain quantum computing simply for a beginner.");
    expect(data.issues).toHaveLength(2);
    expect(data.originalEstimatedTokens).toBeGreaterThan(0);
    expect(data.improvedEstimatedTokens).toBeGreaterThan(0);
    expect(data.modelRecommendation).toBe("Qwen 2.5 7B (local)");
  });

  it("preserves originalPrompt when clarification is needed", async () => {
    generateTextMock.mockResolvedValue({
      output: {
        needsImprovement: true,
        issues: ["Goal is ambiguous"],
        improvedPrompt: "Should not replace original",
        needsClarification: true,
        clarificationQuestion: "Which programming language are you targeting?",
      },
    });

    const response = await handlePromptRecheck(
      new Request("http://localhost/api/prompt-recheck", {
        method: "POST",
        body: JSON.stringify({ prompt: "fix my code" }),
      }),
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.needsClarification).toBe(true);
    expect(data.improvedPrompt).toBe("fix my code");
    expect(data.clarificationQuestion).toBe("Which programming language are you targeting?");
  });

  it("returns 502 if clarification is flagged without a question", async () => {
    generateTextMock.mockResolvedValue({
      output: {
        needsImprovement: false,
        issues: [],
        improvedPrompt: "fix my code",
        needsClarification: true,
        clarificationQuestion: "   ",
      },
    });

    const response = await handlePromptRecheck(
      new Request("http://localhost/api/prompt-recheck", {
        method: "POST",
        body: JSON.stringify({ prompt: "fix my code" }),
      }),
    );
    expect(response.status).toBe(502);
  });
});

describe("Prompt Rechecker UI integration", () => {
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

  it("opens, submits to /api/prompt-recheck, displays analysis, and applies improved prompt to chat input", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        originalPrompt: "explian gravity",
        improvedPrompt: "Explain how gravity works in clear, simple terms.",
        needsImprovement: true,
        issues: ["Corrected spelling of 'explain'"],
        needsClarification: false,
        clarificationQuestion: "",
        originalEstimatedTokens: 4,
        improvedEstimatedTokens: 13,
        estimatedTokenSavings: -9,
        modelRecommendation: "Qwen 2.5 7B (local)",
        recommendationReason: "Qwen 2.5 7B is the currently configured local text model.",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<LEscanorChat threadId="test-thread-recheck" />);

    const chatInput = await screen.findByPlaceholderText("Address L-Escanor...");
    fireEvent.change(chatInput, { target: { value: "explian gravity" } });

    fireEvent.click(screen.getByRole("button", { name: /prompt rechecker/i }));

    const recheckerTextarea = screen.getByLabelText("Prompt to recheck");
    expect((recheckerTextarea as HTMLTextAreaElement).value).toBe("explian gravity");

    fireEvent.click(screen.getByRole("button", { name: /recheck prompt/i }));

    await waitFor(() => {
      expect(screen.getByText("Suggested improvement")).toBeInTheDocument();
    });

    expect(screen.getByText("Corrected spelling of 'explain'")).toBeInTheDocument();
    expect(
      screen.getByText("Explain how gravity works in clear, simple terms."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /use in chat/i }));

    expect((chatInput as HTMLTextAreaElement).value).toBe(
      "Explain how gravity works in clear, simple terms.",
    );
  });
});
