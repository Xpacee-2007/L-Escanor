import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const generateTextMock = vi.fn();

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return {
    ...actual,
    generateText: (...args: unknown[]) => generateTextMock(...args),
  };
});

vi.mock("ai-sdk-ollama", () => ({
  createOllama: vi.fn(() => (modelId: string) => ({ provider: "ollama", modelId })),
  ollama: vi.fn((modelId: string) => ({ provider: "ollama", modelId })),
}));

vi.mock("@ai-sdk/openai", () => ({
  createOpenAI: vi.fn(({ baseURL }: { baseURL?: string } = {}) => ({
    chat: (modelId: string) => ({ provider: baseURL ?? "openai", modelId }),
  })),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: { children: React.ReactNode; to?: string }) => (
    <a href={props.to ?? "#"}>{children}</a>
  ),
  useNavigate: () => vi.fn(),
}));

import { handlePromptRecheck } from "@/lib/l-escanor-prompt-rechecker.server";
import { LEscanorChat } from "@/components/l-escanor-chat";

function makeDiscoveryFetch(models: Array<{ name: string; size?: number }>) {
  return vi.fn(async (url: string | URL | Request) => {
    if (String(url).includes("/api/tags")) {
      return new Response(
        JSON.stringify({
          models: models.map((m) => ({
            name: m.name,
            size: m.size ?? 2.2 * 1024 * 1024 * 1024,
          })),
        }),
        { status: 200 },
      );
    }
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
}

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

  it("uses dynamically discovered local models, analyzes dimensions, and preserves meaning", async () => {
    generateTextMock.mockResolvedValue({
      output: {
        needsImprovement: true,
        issues: ["Spelling error in 'explian'", "Missing target audience"],
        improvedPrompt: "Explain quantum computing simply for a beginner.",
        needsClarification: false,
        clarificationQuestion: "",
        missingInformation: ["Target depth"],
        conflictingRequirements: [],
        analysis: {
          clarity: "Contains typos.",
          completeness: "Missing target audience.",
          ambiguity: "Low ambiguity.",
          missingContext: "None.",
          unnecessaryWording: "None.",
          conflictingRequirements: "None.",
        },
      },
    });

    const response = await handlePromptRecheck(
      new Request("http://localhost/api/prompt-recheck", {
        method: "POST",
        body: JSON.stringify({ prompt: "explian quantm computng" }),
      }),
      { fetchImpl: makeDiscoveryFetch([{ name: "llama3.2:3b" }]), env: {} },
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.needsImprovement).toBe(true);
    expect(data.improvedPrompt).toBe("Explain quantum computing simply for a beginner.");
    expect(data.issues).toHaveLength(2);
    expect(data.analysis.clarity).toBe("Contains typos.");
    expect(data.tokenEstimateMethod).toBe("heuristic-char-4");
    expect(data.originalEstimatedTokens).toBeGreaterThan(0);
    expect(data.improvedEstimatedTokens).toBeGreaterThan(0);
    expect(data.evaluatedBy.displayName).toContain("llama3.2:3b");
    expect(data.recommendation.available).toBe(true);
  });

  it("falls back to free cloud model when local model fails", async () => {
    generateTextMock.mockRejectedValueOnce(new Error("Ollama crashed")).mockResolvedValueOnce({
      output: {
        needsImprovement: true,
        issues: ["Fixed typo"],
        improvedPrompt: "Summarize HTTP caching.",
        needsClarification: false,
        clarificationQuestion: "",
      },
    });

    const response = await handlePromptRecheck(
      new Request("http://localhost/api/prompt-recheck", {
        method: "POST",
        body: JSON.stringify({ prompt: "sumarize HTTP caching" }),
      }),
      {
        fetchImpl: makeDiscoveryFetch([{ name: "llama3.2:3b" }]),
        env: { GEMINI_API_KEY: "test-key" },
      },
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.fallbackUsed).toBe(true);
    expect(data.attemptedModels).toHaveLength(2);
    expect(data.evaluatedBy.provider).toBe("google");
  });

  it("returns 503 when local-only privacy blocks cloud and no local model is installed", async () => {
    const response = await handlePromptRecheck(
      new Request("http://localhost/api/prompt-recheck", {
        method: "POST",
        body: JSON.stringify({ prompt: "Check this prompt", localOnly: true }),
      }),
      {
        fetchImpl: makeDiscoveryFetch([]),
        env: { GEMINI_API_KEY: "test-key" },
      },
    );
    const data = await response.json();

    expect(response.status).toBe(503);
    expect(data.success).toBe(false);
    expect(data.reason).toContain("local-only");
  });

  it("preserves originalPrompt when clarification is needed and appends clarificationAnswer on follow-up", async () => {
    generateTextMock.mockResolvedValueOnce({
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
      { fetchImpl: makeDiscoveryFetch([{ name: "qwen2.5:7b" }]), env: {} },
    );
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.needsClarification).toBe(true);
    expect(data.improvedPrompt).toBe("fix my code");
    expect(data.clarificationQuestion).toBe("Which programming language are you targeting?");

    generateTextMock.mockResolvedValueOnce({
      output: {
        needsImprovement: true,
        issues: [],
        improvedPrompt: "Fix the bug in my TypeScript function.",
        needsClarification: false,
        clarificationQuestion: "",
      },
    });

    const followUp = await handlePromptRecheck(
      new Request("http://localhost/api/prompt-recheck", {
        method: "POST",
        body: JSON.stringify({
          prompt: "fix my code",
          clarificationAnswer: "TypeScript function",
        }),
      }),
      { fetchImpl: makeDiscoveryFetch([{ name: "qwen2.5:7b" }]), env: {} },
    );
    const followData = await followUp.json();
    expect(followUp.status).toBe(200);
    expect(followData.originalPrompt).toContain("TypeScript function");
    expect(followData.improvedPrompt).toBe("Fix the bug in my TypeScript function.");
  });

  it("returns 502 if clarification is flagged without a question across all models", async () => {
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
      { fetchImpl: makeDiscoveryFetch([{ name: "qwen2.5:7b" }]), env: {} },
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

  it("opens, submits to /api/prompt-recheck, displays analysis, and requires explicit Use in chat click", async () => {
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
        evaluatedBy: {
          id: "ollama:llama3.2:3b",
          displayName: "llama3.2:3b (Ollama)",
          provider: "ollama",
          locality: "local",
          tier: "free-local",
        },
        recommendation: {
          recommendedModelName: "llama3.2:3b (Ollama)",
          recommendedModelId: "ollama:llama3.2:3b",
          provider: "ollama",
          locality: "local",
          tier: "free-local",
          available: true,
          availabilityStatus: "available",
          reason: "Local-first default.",
        },
        modelRecommendation: "llama3.2:3b (Ollama)",
        recommendationReason: "Local-first default.",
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

    // Chat input must NOT be modified or submitted until explicit user action
    expect((chatInput as HTMLTextAreaElement).value).toBe("explian gravity");
    expect(screen.getByText("Corrected spelling of 'explain'")).toBeInTheDocument();
    expect(
      screen.getByText("Explain how gravity works in clear, simple terms."),
    ).toBeInTheDocument();

    const recheckerRegion = screen.getByLabelText("Prompt Rechecker");
    fireEvent.click(within(recheckerRegion).getByRole("button", { name: /use in chat/i }));

    expect((chatInput as HTMLTextAreaElement).value).toBe(
      "Explain how gravity works in clear, simple terms.",
    );
  });
});
