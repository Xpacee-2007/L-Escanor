import {
  assembleStructuredPrompt,
  normalizeBulletLines,
  type BuiltPromptResult,
} from "./l-escanor-prompt-builder";

export type ExtractedPromptFields = {
  objective: string;
  context: string;
  targetAudience: string;
  requirements: string[];
  constraints: string[];
  expectedOutput: string;
  toneAndStyle: string;
  missingInformation: string[];
};

export type EditableRebuilderDraft = {
  objective: string;
  context: string;
  targetAudience: string;
  requirementsText: string;
  constraintsText: string;
  expectedOutput: string;
  toneAndStyle: string;
};

const SECTION_HEADER_RE =
  /^(OBJECTIVE|CONTEXT|BACKGROUND|TARGET AUDIENCE|AUDIENCE|REQUIREMENTS|CONSTRAINTS|INSTRUCTIONS|EXPECTED OUTPUT|OUTPUT|FORMAT|TONE AND STYLE|TONE|STYLE)\s*:\s*(.*)$/i;

function canonicalSectionKey(header: string): string {
  const upper = header.toUpperCase();
  if (upper === "BACKGROUND") return "CONTEXT";
  if (upper === "AUDIENCE") return "TARGET AUDIENCE";
  if (upper === "OUTPUT" || upper === "FORMAT") return "EXPECTED OUTPUT";
  if (upper === "TONE" || upper === "STYLE") return "TONE AND STYLE";
  return upper;
}

function cleanBullet(line: string): string {
  return line.replace(/^[-*•\d.)\s]+/, "").trim();
}

function detectMissingInformation(
  fields: Omit<ExtractedPromptFields, "missingInformation">,
): string[] {
  const missing: string[] = [];

  if (!fields.objective) {
    missing.push("Primary objective is missing or unclear.");
  }
  if (!fields.context) {
    missing.push("Context or background details are not specified.");
  }
  if (!fields.targetAudience) {
    missing.push("Target audience or expertise level is not specified.");
  }
  if (fields.requirements.length === 0) {
    missing.push("Specific requirements or acceptance criteria are not specified.");
  }
  if (fields.constraints.length === 0) {
    missing.push("Constraints (e.g. length, exclusions, tools) are not specified.");
  }
  if (!fields.expectedOutput) {
    missing.push("Expected output format is not specified.");
  }
  if (!fields.toneAndStyle) {
    missing.push("Tone and style preferences are not specified.");
  }

  return missing;
}

/**
 * Deterministically analyzes an existing prompt and extracts structural fields
 * without inventing missing requirements. Absent fields remain empty and are
 * reported in `missingInformation`.
 */
export function extractPromptStructureLocally(rawPrompt: string): ExtractedPromptFields {
  const trimmed = rawPrompt.trim();

  if (!trimmed) {
    return {
      objective: "",
      context: "",
      targetAudience: "",
      requirements: [],
      constraints: [],
      expectedOutput: "",
      toneAndStyle: "",
      missingInformation: ["Enter a prompt to analyze."],
    };
  }

  const lines = trimmed.split(/\r?\n/);
  const buckets = new Map<string, string[]>();
  const proseLines: string[] = [];
  let activeKey: string | null = null;
  let rolePrefix = "";

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const headerMatch = line.match(SECTION_HEADER_RE);
    if (headerMatch) {
      activeKey = canonicalSectionKey(headerMatch[1]!);
      const inlineRemainder = headerMatch[2]?.trim();
      const existing = buckets.get(activeKey) ?? [];
      if (inlineRemainder) existing.push(inlineRemainder);
      buckets.set(activeKey, existing);
      continue;
    }

    if (activeKey) {
      const existing = buckets.get(activeKey) ?? [];
      existing.push(line);
      buckets.set(activeKey, existing);
    } else if (/^act as\b/i.test(line) && !rolePrefix) {
      rolePrefix = line;
    } else {
      proseLines.push(line);
    }
  }

  const hasLabeledSections = buckets.size > 0;
  let objective = (buckets.get("OBJECTIVE") ?? []).join(" ").trim();
  let context = (buckets.get("CONTEXT") ?? []).join("\n").trim();
  let targetAudience = (buckets.get("TARGET AUDIENCE") ?? []).join(" ").trim();
  const requirements = (buckets.get("REQUIREMENTS") ?? []).map(cleanBullet).filter(Boolean);
  const constraints = (buckets.get("CONSTRAINTS") ?? []).map(cleanBullet).filter(Boolean);
  let expectedOutput = (buckets.get("EXPECTED OUTPUT") ?? [])
    .map(cleanBullet)
    .filter(Boolean)
    .join("; ");
  let toneAndStyle = (buckets.get("TONE AND STYLE") ?? [])
    .map(cleanBullet)
    .filter(Boolean)
    .join("; ");

  const instructionLines = (buckets.get("INSTRUCTIONS") ?? []).map(cleanBullet).filter(Boolean);
  if (instructionLines.length > 0 && !toneAndStyle) {
    const toneHint = instructionLines.find((item) =>
      /\b(concise|brief|beginner|plain language|thorough|formal|casual|direct|accuracy)\b/i.test(
        item,
      ),
    );
    if (toneHint) toneAndStyle = toneHint;
  }

  if (!hasLabeledSections || (!objective && proseLines.length > 0)) {
    const fullProse = proseLines.join("\n").trim();
    objective = objective || fullProse;

    // Extract explicit cues only when actually written in the prompt.
    const audienceMatch = fullProse.match(
      /\bfor\s+(?:a|an)?\s*(beginner[s]?|intermediate|advanced|executive[s]?|developer[s]?|student[s]?|children|non-technical readers?|technical team)\b/i,
    );
    if (!targetAudience && audienceMatch?.[1]) {
      targetAudience = audienceMatch[1].trim();
    }

    const formatMatch = fullProse.match(
      /\b(?:as|in|using)\s+(?:a|an)?\s*(json|markdown table|comparison table|table|bullet points?|numbered steps?|step-by-step|code|csv)\b/i,
    );
    if (!expectedOutput && formatMatch?.[1]) {
      expectedOutput = formatMatch[1].trim();
    }

    const toneMatch = fullProse.match(
      /\b(concise|brief|short|detailed|thorough|formal|casual|beginner-friendly|simple terms?|simply)\b/i,
    );
    if (!toneAndStyle && toneMatch?.[1]) {
      toneAndStyle = toneMatch[1].trim();
    }

    const limitMatches = fullProse.match(
      /\b(?:under|max(?:imum)?|at most|no more than|within)\s+\d+\s+(?:words?|sentences?|lines?|items?|tokens?)\b/gi,
    );
    if (limitMatches) {
      for (const item of limitMatches) {
        if (!constraints.includes(item.trim())) {
          constraints.push(item.trim());
        }
      }
    }

    const avoidMatches = fullProse.match(/\b(?:do not|don't|avoid|without)\s+[^.,;\n]{3,60}/gi);
    if (avoidMatches) {
      for (const item of avoidMatches) {
        const cleaned = item.trim();
        if (!constraints.includes(cleaned)) {
          constraints.push(cleaned);
        }
      }
    }

    const contextMatch = fullProse.match(
      /\b(?:given|background|context)\s*[:-]?\s*([^.\n]{8,200})/i,
    );
    if (!context && contextMatch?.[1]) {
      context = contextMatch[1].trim();
    }
  }

  if (rolePrefix && !toneAndStyle) {
    toneAndStyle = rolePrefix;
  }

  const base = {
    objective,
    context,
    targetAudience,
    requirements,
    constraints,
    expectedOutput,
    toneAndStyle,
  };

  return {
    ...base,
    missingInformation: detectMissingInformation(base),
  };
}

export function fieldsToEditableDraft(fields: ExtractedPromptFields): EditableRebuilderDraft {
  return {
    objective: fields.objective,
    context: fields.context,
    targetAudience: fields.targetAudience,
    requirementsText: fields.requirements.join("\n"),
    constraintsText: fields.constraints.join("\n"),
    expectedOutput: fields.expectedOutput,
    toneAndStyle: fields.toneAndStyle,
  };
}

/**
 * Rebuilds a clean structured prompt from user-reviewed/edited fields.
 * Reuses `assembleStructuredPrompt` and never invents missing fields.
 */
export function rebuildPromptFromFields(draft: EditableRebuilderDraft): BuiltPromptResult | null {
  const requirements = normalizeBulletLines(draft.requirementsText);
  const constraints = normalizeBulletLines(draft.constraintsText);

  return assembleStructuredPrompt({
    objective: draft.objective,
    ...(draft.context.trim() ? { context: draft.context.trim() } : {}),
    ...(draft.targetAudience.trim() ? { targetAudience: draft.targetAudience.trim() } : {}),
    ...(requirements.length > 0 ? { requirements } : {}),
    ...(constraints.length > 0 ? { constraints } : {}),
    ...(draft.toneAndStyle.trim() ? { toneAndStyle: draft.toneAndStyle.trim() } : {}),
    ...(draft.expectedOutput.trim() ? { expectedOutput: draft.expectedOutput.trim() } : {}),
  });
}
