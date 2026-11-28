import { estimateInputTokens } from "./l-escanor-policy";

export const MAX_PROMPT_OBJECTIVE_CHARS = 4000;
export const MAX_PROMPT_CONSTRAINTS_CHARS = 2000;
export const MAX_PROMPT_CONTEXT_CHARS = 3000;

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
  context?: string;
  targetAudience?: string;
  requirements?: string;
  format?: PromptFormatId;
  tone?: PromptToneId;
  constraints?: string;
};

export type BuiltPromptResult = {
  prompt: string;
  estimatedTokens: number;
};

export type StructuredPromptSections = {
  roleLine?: string;
  objective: string;
  context?: string;
  targetAudience?: string;
  requirements?: string[];
  instructions?: string[];
  constraints?: string[];
  expectedOutput?: string;
  toneAndStyle?: string;
};

export function normalizeBulletLines(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*\d.)\s]+/, "").trim())
    .filter(Boolean);
}

/**
 * Shared prompt assembly primitive used by both Prompt Builder and Prompt Rebuilder
 * so section formatting logic is never duplicated.
 */
export function assembleStructuredPrompt(
  draft: StructuredPromptSections,
): BuiltPromptResult | null {
  const objective = draft.objective.trim();
  if (!objective) return null;

  const sections: string[] = [];

  if (draft.roleLine?.trim()) {
    sections.push(draft.roleLine.trim(), "");
  }

  sections.push("OBJECTIVE:", objective);

  if (draft.context?.trim()) {
    sections.push("", "CONTEXT:", draft.context.trim());
  }

  if (draft.targetAudience?.trim()) {
    sections.push("", "TARGET AUDIENCE:", draft.targetAudience.trim());
  }

  const requirements = (draft.requirements ?? []).map((r) => r.trim()).filter(Boolean);
  if (requirements.length > 0) {
    sections.push("", "REQUIREMENTS:");
    for (const item of requirements) {
      sections.push(`- ${item}`);
    }
  }

  const instructions = (draft.instructions ?? []).map((i) => i.trim()).filter(Boolean);
  if (instructions.length > 0) {
    sections.push("", "INSTRUCTIONS:");
    for (const item of instructions) {
      sections.push(`- ${item}`);
    }
  }

  const constraints = (draft.constraints ?? []).map((c) => c.trim()).filter(Boolean);
  if (constraints.length > 0) {
    sections.push("", "CONSTRAINTS:");
    for (const constraint of constraints) {
      sections.push(`- ${constraint}`);
    }
  }

  if (draft.toneAndStyle?.trim()) {
    sections.push("", "TONE AND STYLE:", draft.toneAndStyle.trim());
  }

  if (draft.expectedOutput?.trim()) {
    sections.push("", "EXPECTED OUTPUT:", `- ${draft.expectedOutput.trim()}`);
  }

  const prompt = sections.join("\n");
  return {
    prompt,
    estimatedTokens: estimateInputTokens(prompt),
  };
}

export function validatePromptBuildInput(input: PromptBuildInput): string[] {
  const errors: string[] = [];
  if (!input.objective.trim()) {
    errors.push("Objective is required.");
  } else if (input.objective.trim().length > MAX_PROMPT_OBJECTIVE_CHARS) {
    errors.push(`Objective cannot exceed ${MAX_PROMPT_OBJECTIVE_CHARS} characters.`);
  }
  if (input.context && input.context.trim().length > MAX_PROMPT_CONTEXT_CHARS) {
    errors.push(`Context cannot exceed ${MAX_PROMPT_CONTEXT_CHARS} characters.`);
  }
  if (input.constraints && input.constraints.trim().length > MAX_PROMPT_CONSTRAINTS_CHARS) {
    errors.push(`Constraints cannot exceed ${MAX_PROMPT_CONSTRAINTS_CHARS} characters.`);
  }
  return errors;
}

export function buildStructuredPrompt(input: PromptBuildInput): BuiltPromptResult | null {
  const objective = input.objective.trim();
  if (!objective || validatePromptBuildInput(input).length > 0) return null;

  const customRole = input.customRole?.trim();
  const roleEntry = PROMPT_ROLES.find((item) => item.id === input.role) ?? PROMPT_ROLES[0];
  const roleLine = customRole ? `Act as ${customRole}.` : roleEntry.instruction;

  const formatEntry = PROMPT_FORMATS.find((item) => item.id === input.format) ?? PROMPT_FORMATS[0];
  const toneEntry = PROMPT_TONES.find((item) => item.id === input.tone) ?? PROMPT_TONES[0];

  const constraints = normalizeBulletLines(input.constraints);
  const requirements = normalizeBulletLines(input.requirements);

  return assembleStructuredPrompt({
    roleLine,
    objective,
    ...(input.context?.trim() ? { context: input.context.trim() } : {}),
    ...(input.targetAudience?.trim() ? { targetAudience: input.targetAudience.trim() } : {}),
    ...(requirements.length > 0 ? { requirements } : {}),
    instructions: [
      "Understand the objective before answering.",
      "State assumptions when information is missing.",
      toneEntry.instruction,
      "Avoid unsupported claims.",
    ],
    ...(constraints.length > 0 ? { constraints } : {}),
    expectedOutput: formatEntry.instruction,
  });
}
