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

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: { children: React.ReactNode; to?: string }) => (
    <a href={props.to ?? "#"}>{children}</a>
  ),
  useNavigate: () => vi.fn(),
}));

import {
  extractPromptStructureLocally,
  fieldsToEditableDraft,
  rebuildPromptFromFields,
} from "@/lib/l-escanor-prompt-rebuilder";
import { handlePromptRebuild } from "@/lib/l-escanor-prompt-rebuilder.server";
import { LEscanorChat } from "@/components/l-escanor-chat";

function makeOllamaFetch(models: string[]) {
  return vi.fn(async (url: string | URL | Request) => {
    if (String(url).includes("/api/tags")) {
      return new Response(
        JSON.stringify({
          models: models.map((name) => ({ name, size: 2 * 1024 * 1024 * 1024 })),
        }),
        { status: 200 },
      );
    }
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
}

describe("Prompt Rebuilder deterministic extractor & rebuilder", () => {
  it("extracts explicit sections and marks absent fields as missing without inventing requirements", () => {
    const prompt = [
      "OBJECTIVE:",
      "Compare SQLite and PostgreSQL for local desktop apps",
      "",
      "CONTEXT:",
      "Single-user Electron application",
      "",
      "CONSTRAINTS:",
      "- Keep under 200 words",
      "",
      "EXPECTED OUTPUT:",
      "- Markdown table",
    ].join("\n");

    const extracted = extractPromptStructureLocally(prompt);
    expect(extracted.objective).toContain("Compare SQLite and PostgreSQL");
    expect(extracted.context).toBe("Single-user Electron application");
    expect(extracted.constraints).toEqual(["Keep under 200 words"]);
    expect(extracted.expectedOutput).toBe("Markdown table");
    // Must not invent audience or requirements
    expect(extracted.targetAudience).toBe("");
    expect(extracted.requirements).toEqual([]);
    expect(
      extracted.missingInformation.some((m) => m.toLowerCase().includes("target audience")),
    ).toBe(true);
    expect(extracted.missingInformation.some((m) => m.toLowerCase().includes("requirements"))).toBe(
      true,
    );
  });

  it("extracts natural-language cues conservatively and rebuilds edited fields", () => {
    const extracted = extractPromptStructureLocally(
      "Explain GraphQL caching for beginners in a comparison table under 150 words",
    );

    expect(extracted.objective).toContain("Explain GraphQL caching");
    expect(extracted.targetAudience).toBe("beginners");
    expect(extracted.expectedOutput).toBe("comparison table");
    expect(extracted.constraints).toContain("under 150 words");

    const draft = fieldsToEditableDraft(extracted);
    draft.requirementsText = "Include cache invalidation example";
    const rebuilt = rebuildPromptFromFields(draft);

    expect(rebuilt).not.toBeNull();
    expect(rebuilt?.prompt).toContain("OBJECTIVE:");
    expect(rebuilt?.prompt).toContain("TARGET AUDIENCE:\nbeginners");
    expect(rebuilt?.prompt).toContain("REQUIREMENTS:\n- Include cache invalidation example");
    expect(rebuilt?.prompt).toContain("EXPECTED OUTPUT:\n- comparison table");
  });

  it("returns null when rebuilding with an empty objective", () => {
    const result = rebuildPromptFromFields({
      objective: "   ",
      context: "",
      targetAudience: "",
      requirementsText: "",
      constraintsText: "",
      expectedOutput: "",
      toneAndStyle: "",
    });
    expect(result).toBeNull();
  });
});

describe("handlePromptRebuild server endpoint", () => {
  beforeEach(() => {
    generateTextMock.mockReset();
  });

  it("returns 503 when no eligible model is available", async () => {
    const response = await handlePromptRebuild(
      new Request("http://localhost/api/prompt-rebuild", {
        method: "POST",
        body: JSON.stringify({ prompt: "Write a test plan" }),
      }),
      { fetchImpl: makeOllamaFetch([]), env: {} },
    );
    expect(response.status).toBe(503);
  });

  it("extracts structured fields using an available local model", async () => {
    generateTextMock.mockResolvedValue({
      output: {
        objective: "Write an API test plan",
        context: "",
        targetAudience: "QA engineers",
        requirements: ["Cover error cases"],
        constraints: [],
        expectedOutput: "Checklist",
        toneAndStyle: "",
        missingInformation: ["Context", "Constraints"],
      },
    });

    const response = await handlePromptRebuild(
      new Request("http://localhost/api/prompt-rebuild", {
        method: "POST",
        body: JSON.stringify({ prompt: "Write an API test plan for QA engineers as a checklist" }),
      }),
      { fetchImpl: makeOllamaFetch(["qwen2.5:7b"]), env: {} },
    );
    const data = await response.json();
    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.fields.objective).toBe("Write an API test plan");
    expect(data.fields.context).toBe("");
    expect(data.fields.missingInformation).toContain("Context");
  });
});

describe("Unified Rebuilder → Rechecker → Chat UI workflow", () => {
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

  it("extracts prompt locally in Rebuilder, edits fields, hands off to Rechecker, and requires explicit chat apply", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        originalPrompt: "draft",
        improvedPrompt: "Reviewed and polished prompt for chat.",
        needsImprovement: true,
        issues: ["Tightened phrasing"],
        needsClarification: false,
        clarificationQuestion: "",
        originalEstimatedTokens: 12,
        improvedEstimatedTokens: 9,
        estimatedTokenSavings: 3,
        modelRecommendation: "llama3.2:3b (Ollama)",
        recommendationReason: "Local-first model available.",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<LEscanorChat threadId="test-rebuilder-flow" />);

    const chatInput = await screen.findByPlaceholderText("Address L-Escanor...");
    fireEvent.change(chatInput, {
      target: { value: "Explain indexing for beginners under 100 words" },
    });

    fireEvent.click(screen.getByRole("button", { name: /prompt rebuilder/i }));
    const rebuilderRegion = screen.getByLabelText("Prompt Rebuilder");

    expect(
      (within(rebuilderRegion).getByLabelText("Target audience") as HTMLInputElement).value,
    ).toBe("beginners");

    fireEvent.change(within(rebuilderRegion).getByLabelText(/Requirements/i), {
      target: { value: "Give one SQL B-tree example" },
    });

    fireEvent.click(
      within(rebuilderRegion).getByRole("button", { name: /recheck rebuilt prompt/i }),
    );

    const recheckerRegion = screen.getByLabelText("Prompt Rechecker");
    const recheckerDraft = within(recheckerRegion).getByLabelText(
      "Prompt to recheck",
    ) as HTMLTextAreaElement;
    expect(recheckerDraft.value).toContain("Give one SQL B-tree example");

    fireEvent.click(within(recheckerRegion).getByRole("button", { name: /recheck prompt/i }));

    await waitFor(() => {
      expect(screen.getByText("Reviewed and polished prompt for chat.")).toBeInTheDocument();
    });

    // Chat input remains unchanged until explicit user approval
    expect((chatInput as HTMLTextAreaElement).value).toBe(
      "Explain indexing for beginners under 100 words",
    );

    fireEvent.click(within(recheckerRegion).getByRole("button", { name: /use in chat/i }));
    expect((chatInput as HTMLTextAreaElement).value).toBe("Reviewed and polished prompt for chat.");
  });
});
