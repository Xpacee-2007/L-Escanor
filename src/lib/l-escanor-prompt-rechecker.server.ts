import { generateText, Output } from "ai";
import { z } from "zod";

import {
  discoverModelCatalog,
  recommendModelForPrompt,
  selectPromptIntelligenceCandidates,
  type CatalogDiscoveryOptions,
} from "./l-escanor-model-catalog.server";
import type { ModelRecommendation, PromptPolicyPreferences } from "./l-escanor-model-types";

const PromptDiagnosticsSchema = z.object({
  clarity: z.string().max(400).optional().default(""),
  completeness: z.string().max(400).optional().default(""),
  ambiguity: z.string().max(400).optional().default(""),
  missingContext: z.string().max(400).optional().default(""),
  unnecessaryWording: z.string().max(400).optional().default(""),
  conflictingRequirements: z.string().max(400).optional().default(""),
});

const PromptRecheckSchema = z.object({
  needsImprovement: z.boolean(),
  issues: z.array(z.string()).max(10),
  improvedPrompt: z.string().max(10000),
  needsClarification: z.boolean(),
  clarificationQuestion: z.string().max(1000),
  missingInformation: z.array(z.string()).max(8).optional().default([]),
  conflictingRequirements: z.array(z.string()).max(6).optional().default([]),
  analysis: PromptDiagnosticsSchema.optional(),
});

const MAX_PROMPT_LENGTH = 10000;
const MAX_CLARIFICATION_LENGTH = 2000;

export type PromptRecheckResponse = {
  success: true;
  originalPrompt: string;
  improvedPrompt: string;
  needsImprovement: boolean;
  issues: string[];
  missingInformation: string[];
  conflictingRequirements: string[];
  analysis: {
    clarity: string;
    completeness: string;
    ambiguity: string;
    missingContext: string;
    unnecessaryWording: string;
    conflictingRequirements: string;
  };
  needsClarification: boolean;
  clarificationQuestion: string;
  originalEstimatedTokens: number;
  improvedEstimatedTokens: number;
  estimatedTokenSavings: number;
  tokenEstimateMethod: "heuristic-char-4";
  tokenEstimateNote: string;
  evaluatedBy: {
    id: string;
    displayName: string;
    provider: string;
    locality: string;
    tier: string;
  };
  attemptedModels: string[];
  fallbackUsed: boolean;
  recommendation: ModelRecommendation;
  modelRecommendation: string;
  recommendationReason: string;
};

function estimateTokensHeuristic(text: string): number {
  return Math.ceil(text.length / 4);
}

function parsePolicyPreferences(body: Record<string, unknown>): PromptPolicyPreferences {
  const localOnly = body["localOnly"] === true;
  const allowPaidModels = body["allowPaidModels"] === true;
  const preferredRaw = body["preferredModelId"];
  const preferredModelId =
    typeof preferredRaw === "string" && preferredRaw.trim() ? preferredRaw.trim() : undefined;

  return {
    localOnly,
    allowPaidModels,
    ...(preferredModelId ? { preferredModelId } : {}),
  };
}

export async function handlePromptRecheck(
  request: Request,
  discoveryOptions?: CatalogDiscoveryOptions,
) {
  if (request.method !== "POST") {
    return Response.json(
      { success: false, reason: "Method not allowed." },
      { status: 405, headers: { Allow: "POST" } },
    );
  }

  let rawBody: unknown;

  try {
    rawBody = await request.json();
  } catch {
    return Response.json({ success: false, reason: "Invalid JSON request." }, { status: 400 });
  }

  if (typeof rawBody !== "object" || rawBody === null || Array.isArray(rawBody)) {
    return Response.json({ success: false, reason: "Invalid JSON request." }, { status: 400 });
  }

  const body = rawBody as Record<string, unknown>;
  const rawPrompt = body["prompt"];

  if (
    typeof rawPrompt !== "string" ||
    !rawPrompt.trim() ||
    rawPrompt.trim().length > MAX_PROMPT_LENGTH
  ) {
    return Response.json({ success: false, reason: "Invalid prompt." }, { status: 400 });
  }

  const rawClarification = body["clarificationAnswer"];
  const clarificationAnswer = typeof rawClarification === "string" ? rawClarification.trim() : "";
  if (clarificationAnswer.length > MAX_CLARIFICATION_LENGTH) {
    return Response.json(
      { success: false, reason: "Clarification answer exceeds maximum length." },
      { status: 400 },
    );
  }

  const basePrompt = rawPrompt.trim();
  const originalPrompt = clarificationAnswer
    ? `${basePrompt}\n\nUSER CLARIFICATION:\n${clarificationAnswer}`
    : basePrompt;

  if (originalPrompt.length > MAX_PROMPT_LENGTH) {
    return Response.json(
      { success: false, reason: "Combined prompt exceeds maximum length." },
      { status: 400 },
    );
  }

  const prefs = parsePolicyPreferences(body);
  const catalog = await discoverModelCatalog({
    ...discoveryOptions,
    localOnly: prefs.localOnly,
    allowPaidModels: prefs.allowPaidModels,
  });

  const candidates = selectPromptIntelligenceCandidates(catalog, prefs, discoveryOptions);
  const recommendation = recommendModelForPrompt({
    prompt: originalPrompt,
    catalog,
    prefs,
  });

  if (candidates.length === 0) {
    return Response.json(
      {
        success: false,
        reason: prefs.localOnly
          ? "No local Ollama model is currently available while local-only privacy mode is active."
          : "No eligible local or free AI model is currently available. Start Ollama or configure a free cloud API key on the server.",
        recommendation,
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const attemptedModels: string[] = [];
  let lastInvalidOutput = false;

  for (const candidate of candidates) {
    attemptedModels.push(candidate.descriptor.displayName);

    try {
      const { output } = await generateText({
        model: candidate.createLanguageModel(),
        output: Output.object({
          schema: PromptRecheckSchema,
          name: "prompt_recheck",
          description:
            "A validated multi-dimensional analysis and meaning-preserving improvement of the user's prompt.",
        }),
        system: `You are L-Escanor's Prompt Rechecker.

Analyze the user's prompt across clarity, completeness, ambiguity, missing context, unnecessary wording, and conflicting requirements. Improve it ONLY when genuine improvement is needed.

Rules:
- Strictly preserve the user's original intent, language, technical names, filenames, URLs, code, numbers, constraints, and requested output format.
- Always correct clear grammar, spelling, capitalization, and punctuation errors, even when intent is understandable.
- Flag conflicting requirements (e.g. "1-sentence comprehensive essay") in conflictingRequirements and resolve or ask clarification instead of silently dropping requirements.
- Identify genuine missing context/information in missingInformation without inventing details.
- Remove unnecessary conversational filler or redundancy when doing so preserves meaning.
- Do not expand a prompt merely to sound formal, and do not add unrequested requirements.
- If essential information is missing and cannot be safely inferred, set needsClarification to true and ask one concise clarificationQuestion.
- When clarification is required, keep improvedPrompt equal to the original prompt and do not assume missing details.
- If the prompt is already clear and effective, set needsImprovement to false and return it unchanged.
- Return an empty clarificationQuestion when needsClarification is false.`,
        prompt: `Analyze the prompt below. Preserve intent and technical artifacts strictly.

${originalPrompt}`,
        maxOutputTokens: 1400,
      });

      if (!output) {
        lastInvalidOutput = true;
        continue;
      }

      const parsed = PromptRecheckSchema.safeParse(output);
      if (!parsed.success) {
        lastInvalidOutput = true;
        continue;
      }

      const data = parsed.data;
      const clarificationQuestion = data.needsClarification
        ? data.clarificationQuestion.trim()
        : "";

      if (data.needsClarification && !clarificationQuestion) {
        lastInvalidOutput = true;
        continue;
      }

      const improvedPrompt = data.needsClarification
        ? originalPrompt
        : data.needsImprovement
          ? data.improvedPrompt.trim()
          : originalPrompt;

      if (!improvedPrompt) {
        lastInvalidOutput = true;
        continue;
      }

      const issues = data.issues.map((issue) => issue.trim()).filter(Boolean);
      const missingInformation = data.missingInformation.map((item) => item.trim()).filter(Boolean);
      const conflictingRequirements = data.conflictingRequirements
        .map((item) => item.trim())
        .filter(Boolean);

      const needsImprovement =
        !data.needsClarification && data.needsImprovement && improvedPrompt !== originalPrompt;

      const originalEstimatedTokens = estimateTokensHeuristic(originalPrompt);
      const improvedEstimatedTokens = estimateTokensHeuristic(improvedPrompt);

      const payload: PromptRecheckResponse = {
        success: true,
        originalPrompt,
        improvedPrompt,
        needsImprovement,
        issues,
        missingInformation,
        conflictingRequirements,
        analysis: {
          clarity: data.analysis?.clarity?.trim() ?? "",
          completeness: data.analysis?.completeness?.trim() ?? "",
          ambiguity: data.analysis?.ambiguity?.trim() ?? "",
          missingContext: data.analysis?.missingContext?.trim() ?? "",
          unnecessaryWording: data.analysis?.unnecessaryWording?.trim() ?? "",
          conflictingRequirements: data.analysis?.conflictingRequirements?.trim() ?? "",
        },
        needsClarification: data.needsClarification,
        clarificationQuestion,
        originalEstimatedTokens,
        improvedEstimatedTokens,
        estimatedTokenSavings: originalEstimatedTokens - improvedEstimatedTokens,
        tokenEstimateMethod: "heuristic-char-4",
        tokenEstimateNote:
          "Estimated using ~4 characters per token heuristic; not an exact model tokenizer count.",
        evaluatedBy: {
          id: candidate.descriptor.id,
          displayName: candidate.descriptor.displayName,
          provider: candidate.descriptor.provider,
          locality: candidate.descriptor.locality,
          tier: candidate.descriptor.tier,
        },
        attemptedModels,
        fallbackUsed: attemptedModels.length > 1,
        recommendation,
        modelRecommendation: recommendation.recommendedModelName,
        recommendationReason: recommendation.reason,
      };

      return Response.json(payload, {
        headers: { "Cache-Control": "no-store" },
      });
    } catch (error) {
      console.error(
        `L-Escanor prompt recheck candidate failed (${candidate.descriptor.id}):`,
        error,
      );
      continue;
    }
  }

  return Response.json(
    {
      success: false,
      reason: lastInvalidOutput
        ? "Prompt rechecking returned an invalid structured result across available models."
        : "Prompt rechecking failed across all available local/free models.",
      attemptedModels,
      recommendation,
    },
    { status: lastInvalidOutput ? 502 : 500, headers: { "Cache-Control": "no-store" } },
  );
}
