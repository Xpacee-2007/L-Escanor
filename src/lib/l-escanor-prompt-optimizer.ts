import { estimateTokensHeuristic } from "./l-escanor-token-accounting";

export type PromptOptimizationMode = "conservative" | "balanced" | "efficient";

export type PromptOptimizationDiagnostics = {
  fillerRemoved: number;
  redundantPhrasesReplaced: number;
  repeatedInstructionsRemoved: number;
  duplicateConstraintsRemoved: number;
  unclearInstructions: string[];
};

export type PromptOptimizationComparison = {
  id: string;
  timestamp: number;
  mode: PromptOptimizationMode;
  originalPrompt: string;
  optimizedPrompt: string;
  originalLength: number;
  optimizedLength: number;
  originalTokens: number;
  optimizedTokens: number;
  tokenDelta: number;
  reductionPercent: number | null;
  measurementMethod: "heuristic-char-4";
  isActualMeasurement: false;
  changed: boolean;
  preservedTechnicalTokens: boolean;
  diagnostics: PromptOptimizationDiagnostics;
  disclaimer: string;
};

/**
 * Exact efficiency reduction formula:
 * Reduction (%) = ((Original tokens - Optimized tokens) / Original tokens) * 100
 * Safely handles zero-token or invalid inputs by returning null.
 */
export function calculateEfficiencyReductionPercent(
  originalTokens: number,
  optimizedTokens: number,
): number | null {
  if (
    !Number.isFinite(originalTokens) ||
    !Number.isFinite(optimizedTokens) ||
    originalTokens <= 0 ||
    optimizedTokens < 0
  ) {
    return null;
  }
  const pct = ((originalTokens - optimizedTokens) / originalTokens) * 100;
  return Number(pct.toFixed(1));
}

const LEAD_IN_FILLER_RE =
  /^(?:(?:hi|hello|hey|greetings)(?:\s+l-?escanor)?[,!.\s]+)?(?:(?:please\s+)?(?:could|can|would)\s+you\s+(?:please\s+)?|(?:please\s+)?help\s+me\s+(?:to\s+)?|i\s+(?:would\s+like|want)\s+you\s+to\s+|please\s+)/i;

const CLOSING_FILLER_RE =
  /(?:\s*(?:thank\s+you(?:\s+in\s+advance)?|thanks(?:\s+a\s+lot)?|i\s+really\s+appreciate\s+it|hope\s+this\s+helps)[!.]*\s*)$/i;

const BALANCED_PHRASE_MAP: Array<[RegExp, string]> = [
  [/\bin order to\b/gi, "to"],
  [/\bdue to the fact that\b/gi, "because"],
  [/\bat this point in time\b/gi, "now"],
  [/\bat the present time\b/gi, "now"],
  [/\bfor the purpose of\b/gi, "for"],
  [/\bin the event that\b/gi, "if"],
  [/\bwith regards? to\b/gi, "about"],
  [/\b(?:kindly|basically|actually|honestly|literally)\b/gi, ""],
  [/\bplease note that\b/gi, ""],
];

const EFFICIENT_PHRASE_MAP: Array<[RegExp, string]> = [
  [/\bmake sure (?:that )?you\b/gi, "ensure you"],
  [/\bit is (?:very )?important (?:that )?you\b/gi, ""],
  [/\bi would appreciate it if you could\b/gi, ""],
  [/\bwhen generating your response,?\s*/gi, ""],
  [/\bkeep in mind that\b/gi, "note:"],
  [/\bas detailed and thorough as possible\b/gi, "thoroughly"],
];

const CRITICAL_CONSTRAINT_LINE_RE =
  /\b(must|never|always|do not|don't|only|exact|strict|require|required|constraint|format|return|output|preserve)\b/i;

type ProtectedMaskResult = {
  maskedText: string;
  spans: string[];
};

const PROTECTED_TOKEN_PATTERNS = [
  /```[\s\S]*?```/g, // fenced code blocks
  /`[^`\n]+`/g, // inline code
  /https?:\/\/\S+/gi, // URLs
  /(?:[A-Za-z]:\\[^\s,;)"']+|(?:\/[A-Za-z0-9._-]+){2,})/g, // Windows / Unix file paths
  /"[^"\n]{2,120}"/g, // quoted literals
  /'[^'\n]{2,120}'/g,
];

function maskProtectedSpans(input: string): ProtectedMaskResult {
  const spans: string[] = [];
  let text = input;

  for (const pattern of PROTECTED_TOKEN_PATTERNS) {
    text = text.replace(pattern, (match) => {
      const token = `__ESCANOR_PROTECTED_${spans.length}__`;
      spans.push(match);
      return token;
    });
  }

  return { maskedText: text, spans };
}

function unmaskProtectedSpans(masked: string, spans: string[]): string {
  return masked.replace(/__ESCANOR_PROTECTED_(\d+)__/g, (full, idxRaw) => {
    const idx = Number(idxRaw);
    return Number.isInteger(idx) && spans[idx] !== undefined ? spans[idx] : full;
  });
}

function extractTechnicalSignatureTokens(prompt: string): string[] {
  const matches = new Set<string>();
  const backticks = prompt.match(/`[^`\n]+`/g) ?? [];
  for (const item of backticks) matches.add(item);

  const paths = prompt.match(/(?:[A-Za-z]:\\[^\s,;)"']+|(?:\/[A-Za-z0-9._-]+){2,})/g) ?? [];
  for (const p of paths) matches.add(p);

  const identifiers = prompt.match(/\b(?:[a-z]+[A-Z][A-Za-z0-9]*|[a-z]+_[a-z0-9_]+)\b/g) ?? [];
  for (const id of identifiers) matches.add(id);

  return [...matches];
}

function detectUnclearInstructions(prompt: string): string[] {
  const warnings: string[] = [];
  const lower = prompt.toLowerCase();
  if (/\b(fix it|make it better|handle everything|do the thing|improve stuff)\b/i.test(lower)) {
    warnings.push(
      "Contains vague target phrasing ('fix it' / 'make it better'). Specify exact scope or expected output.",
    );
  }
  if (prompt.trim().length > 20 && prompt.trim().split(/\s+/).length < 5) {
    warnings.push("Prompt is very short; clarify expected output format or constraints if needed.");
  }
  return warnings;
}

function deduplicateLines(text: string, diagnostics: PromptOptimizationDiagnostics): string {
  const lines = text.split(/\r?\n/);
  const seen = new Set<string>();
  const kept: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (kept.length > 0 && kept[kept.length - 1] !== "") {
        kept.push("");
      }
      continue;
    }

    const canonical = trimmed
      .replace(/^[-*•]\s*/, "")
      .replace(/[.,;:!?]+$/, "")
      .replace(/\s+/g, " ")
      .toLowerCase();

    if (seen.has(canonical)) {
      if (CRITICAL_CONSTRAINT_LINE_RE.test(trimmed)) {
        diagnostics.duplicateConstraintsRemoved += 1;
      } else {
        diagnostics.repeatedInstructionsRemoved += 1;
      }
      continue;
    }

    seen.add(canonical);
    kept.push(trimmed);
  }

  return kept.join("\n").trim();
}

function deduplicateSentencesInParagraphs(
  text: string,
  diagnostics: PromptOptimizationDiagnostics,
): string {
  const paragraphs = text.split(/\n{2,}/);
  const processed = paragraphs.map((paragraph) => {
    if (paragraph.includes("\n") || paragraph.includes("__ESCANOR_PROTECTED_")) {
      return paragraph;
    }
    const sentences = paragraph
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (sentences.length <= 1) return paragraph;

    const seen = new Set<string>();
    const kept: string[] = [];
    for (const sentence of sentences) {
      const normalized = sentence
        .toLowerCase()
        .replace(/[.,!?]+$/, "")
        .replace(/\s+/g, " ");
      if (seen.has(normalized)) {
        diagnostics.repeatedInstructionsRemoved += 1;
        continue;
      }
      seen.add(normalized);
      kept.push(sentence);
    }
    return kept.join(" ");
  });
  return processed.join("\n\n").trim();
}

function cleanSpacingPreservingNewlines(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/[ \t]{2,}/g, " ")
        .replace(/\s+([,.;:!?])/g, "$1")
        .trim(),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Optimizes prompts safely across conservative, balanced, and efficient modes.
 * Protected code spans, identifiers, paths, URLs, and quoted requirements are masked
 * so critical technical instructions are never stripped solely to lower token count.
 */
export function optimizePrompt(
  rawPrompt: string,
  mode: PromptOptimizationMode = "balanced",
): PromptOptimizationComparison {
  const originalPrompt = rawPrompt.trim();
  const originalLength = originalPrompt.length;
  const originalTokens = estimateTokensHeuristic(originalPrompt);

  const diagnostics: PromptOptimizationDiagnostics = {
    fillerRemoved: 0,
    redundantPhrasesReplaced: 0,
    repeatedInstructionsRemoved: 0,
    duplicateConstraintsRemoved: 0,
    unclearInstructions: detectUnclearInstructions(originalPrompt),
  };

  if (!originalPrompt) {
    return {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      mode,
      originalPrompt,
      optimizedPrompt: "",
      originalLength: 0,
      optimizedLength: 0,
      originalTokens: 0,
      optimizedTokens: 0,
      tokenDelta: 0,
      reductionPercent: null,
      measurementMethod: "heuristic-char-4",
      isActualMeasurement: false,
      changed: false,
      preservedTechnicalTokens: true,
      diagnostics,
      disclaimer:
        "Heuristic token estimate (chars/4). Enter a prompt to inspect potential optimization.",
    };
  }

  const techSignatures = extractTechnicalSignatureTokens(originalPrompt);
  const { maskedText, spans } = maskProtectedSpans(originalPrompt);
  let candidate = maskedText;

  // Step 1 (All modes): Remove conversational greeting/closing filler outside protected spans
  const withoutLead = candidate.replace(LEAD_IN_FILLER_RE, "").trim();
  if (withoutLead && withoutLead !== candidate) {
    diagnostics.fillerRemoved += 1;
    candidate = withoutLead.charAt(0).toUpperCase() + withoutLead.slice(1);
  }
  const withoutClosing = candidate.replace(CLOSING_FILLER_RE, "").trim();
  if (withoutClosing && withoutClosing !== candidate) {
    diagnostics.fillerRemoved += 1;
    candidate = withoutClosing;
  }

  // Deduplicate exact duplicate lines in all modes
  candidate = deduplicateLines(candidate, diagnostics);

  if (mode === "balanced" || mode === "efficient") {
    for (const [pattern, replacement] of BALANCED_PHRASE_MAP) {
      const next = candidate.replace(pattern, replacement);
      if (next !== candidate) {
        diagnostics.redundantPhrasesReplaced += 1;
        candidate = next;
      }
    }
    candidate = deduplicateSentencesInParagraphs(candidate, diagnostics);
  }

  if (mode === "efficient") {
    for (const [pattern, replacement] of EFFICIENT_PHRASE_MAP) {
      const next = candidate.replace(pattern, replacement);
      if (next !== candidate) {
        diagnostics.redundantPhrasesReplaced += 1;
        candidate = next;
      }
    }
  }

  candidate = cleanSpacingPreservingNewlines(candidate);
  const restored = unmaskProtectedSpans(candidate, spans) || originalPrompt;

  // Safety guarantee: verify every critical technical signature token survived intact
  const preservedTechnicalTokens = techSignatures.every((token) => restored.includes(token));
  const optimizedPrompt = preservedTechnicalTokens ? restored : originalPrompt;

  const optimizedLength = optimizedPrompt.length;
  const optimizedTokens = estimateTokensHeuristic(optimizedPrompt);
  const tokenDelta = originalTokens - optimizedTokens;
  const reductionPercent = calculateEfficiencyReductionPercent(originalTokens, optimizedTokens);

  return {
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    mode,
    originalPrompt,
    optimizedPrompt,
    originalLength,
    optimizedLength,
    originalTokens,
    optimizedTokens,
    tokenDelta,
    reductionPercent,
    measurementMethod: "heuristic-char-4",
    isActualMeasurement: false,
    changed: optimizedPrompt !== originalPrompt,
    preservedTechnicalTokens,
    diagnostics,
    disclaimer:
      "Heuristic comparison (chars/4). Shorter prompts reduce estimated input tokens, but accuracy requires preserving intent—review before applying.",
  };
}
