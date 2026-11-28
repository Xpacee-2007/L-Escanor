import { estimateInputTokens } from "./l-escanor-policy";

export const PROMPT_ROLES = [
  {
    id: "general",
    label: "General assistant",
    instruction: "Act as a knowledgeable and capable assistant.",
  },
  {
    id: "engineer",
    label: "Software engineer",
    instruction: "Act as a senior software engineer focused on correctness and maintainability.",
  },
  {
    id: "tutor",
    label: "Math & science tutor",
    instruction: "Act as a clear math and science tutor who explains reasoning step by step.",
  },
  {
    id: "analyst",
    label: "Research & data analyst",
    instruction:
      "Act as an analytical problem solver who distinguishes facts, assumptions, and trade-offs.",
  },
  {
    id: "writer",
    label: "Technical writer",
    instruction: "Act as a concise technical writer focused on clarity and structure.",
  },
] as const;

export const PROMPT_FORMATS = [
  {
    id: "structured",
    label: "Structured answer",
    instruction: "Provide a well-structured, actionable response.",
  },
  {
    id: "step-by-step",
    label: "Step-by-step",
    instruction: "Break the solution down into clear numbered steps.",
  },
  {
    id: "concise",
    label: "Concise bullets",
    instruction: "Reply using concise bullet points with no filler.",
  },
  {
    id: "code",
    label: "Code + explanation",
    instruction: "Provide clean, runnable code followed by a brief explanation.",
  },
  {
    id: "table",
    label: "Comparison table",
    instruction: "Summarize key options or comparisons in a structured Markdown table.",
  },
] as const;

export const PROMPT_TONES = [
  {
    id: "balanced",
    label: "Balanced & clear",
    instruction: "Prioritize accuracy, relevance, and clarity.",
  },
  {
    id: "concise",
    label: "Minimal tokens",
    instruction: "Be brief and direct; avoid repetition and unnecessary introduction.",
  },
  {
    id: "detailed",
    label: "Thorough",
    instruction: "Include edge cases, examples, and reasoning where helpful.",
  },
  {
    id: "beginner",
    label: "Beginner-friendly",
    instruction: "Explain concepts in plain language and define technical terms briefly.",
  },
] as const;

export type PromptRoleId = (typeof PROMPT_ROLES)[number]["id"];
export type PromptFormatId = (typeof PROMPT_FORMATS)[number]["id"];
export type PromptToneId = (typeof PROMPT_TONES)[number]["id"];

export type PromptBuildInput = {
  objective: string;
  role?: PromptRoleId;
  customRole?: string;
  format?: PromptFormatId;
  tone?: PromptToneId;
  constraints?: string;
};

export type BuiltPromptResult = {
  prompt: string;
  estimatedTokens: number;
};

export function buildStructuredPrompt(input: PromptBuildInput): BuiltPromptResult | null {
  const objective = input.objective.trim();
  if (!objective) return null;

  const customRole = input.customRole?.trim();
  const roleEntry = PROMPT_ROLES.find((item) => item.id === input.role) ?? PROMPT_ROLES[0];
  const roleLine = customRole ? `Act as ${customRole}.` : roleEntry.instruction;

  const formatEntry = PROMPT_FORMATS.find((item) => item.id === input.format) ?? PROMPT_FORMATS[0];
  const toneEntry = PROMPT_TONES.find((item) => item.id === input.tone) ?? PROMPT_TONES[0];

  const constraints =
    input.constraints
      ?.split(/\r?\n/)
      .map((line) => line.replace(/^[-*]\s*/, "").trim())
      .filter(Boolean) ?? [];

  const sections: string[] = [
    roleLine,
    "",
    "OBJECTIVE:",
    objective,
    "",
    "INSTRUCTIONS:",
    "- Understand the objective before answering.",
    "- State assumptions when information is missing.",
    `- ${toneEntry.instruction}`,
    "- Avoid unsupported claims.",
  ];

  if (constraints.length > 0) {
    sections.push("", "CONSTRAINTS:");
    for (const constraint of constraints) {
      sections.push(`- ${constraint}`);
    }
  }

  sections.push("", "EXPECTED OUTPUT:", `- ${formatEntry.instruction}`);

  const prompt = sections.join("\n");
  return {
    prompt,
    estimatedTokens: estimateInputTokens(prompt),
  };
}
