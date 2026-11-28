import { generateText, Output } from "ai";
import { z } from "zod";

import {
  discoverModelCatalog,
  selectPromptIntelligenceCandidates,
  type CatalogDiscoveryOptions,
} from "./l-escanor-model-catalog.server";
import type { PromptPolicyPreferences } from "./l-escanor-model-types";
import type { ExtractedPromptFields } from "./l-escanor-prompt-rebuilder";

const PromptRebuildSchema = z.object({
  objective: z.string().max(4000),
  context: z.string().max(3000),
  targetAudience: z.string().max(500),
  requirements: z.array(z.string().max(500)).max(12),
  constraints: z.array(z.string().max(500)).max(12),
  expectedOutput: z.string().max(1000),
  toneAndStyle: z.string().max(500),
  missingInformation: z.array(z.string().max(500)).max(10),
});

const MAX_PROMPT_LENGTH = 10000;

export async function handlePromptRebuild(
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

  const prefs: PromptPolicyPreferences = {
    localOnly: body["localOnly"] === true,
    allowPaidModels: body["allowPaidModels"] === true,
    ...(typeof body["preferredModelId"] === "string" && body["preferredModelId"].trim()
      ? { preferredModelId: body["preferredModelId"].trim() }
      : {}),
  };

  const catalog = await discoverModelCatalog({
    ...discoveryOptions,
    localOnly: prefs.localOnly,
    allowPaidModels: prefs.allowPaidModels,
  });

  const candidates = selectPromptIntelligenceCandidates(catalog, prefs, discoveryOptions);
  if (candidates.length === 0) {
    return Response.json(
      {
        success: false,
        reason: prefs.localOnly
          ? "No local Ollama model is available under local-only privacy mode. Use local deterministic extraction instead."
          : "No eligible local or free model is currently available. Use local deterministic extraction instead.",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const prompt = rawPrompt.trim();
  const attemptedModels: string[] = [];

  for (const candidate of candidates) {
    attemptedModels.push(candidate.descriptor.displayName);

    try {
      const { output } = await generateText({
        model: candidate.createLanguageModel(),
        output: Output.object({
          schema: PromptRebuildSchema,
          name: "prompt_rebuild_extract",
          description: "Extracts explicit prompt structure without inventing missing requirements.",
        }),
        system: `You are L-Escanor's Prompt Rebuilder analyzer.

Analyze the user's existing prompt and extract ONLY what is genuinely present into structured fields:
- objective
- context
- targetAudience
- requirements
- constraints
- expectedOutput
- toneAndStyle
- missingInformation

STRICT RULES:
- Never invent or guess missing requirements, context, audience, constraints, or output format.
- Leave absent string fields as "" and absent array fields as [].
- List genuinely missing or underspecified details in missingInformation so the user can fill them in or clarify.`,
        prompt: `Extract the structural fields from this prompt without inventing missing details:\n\n${prompt}`,
        maxOutputTokens: 1200,
      });

      const parsed = PromptRebuildSchema.safeParse(output);
      if (!parsed.success) continue;

      const fields: ExtractedPromptFields = {
        objective: parsed.data.objective.trim(),
        context: parsed.data.context.trim(),
        targetAudience: parsed.data.targetAudience.trim(),
        requirements: parsed.data.requirements.map((item) => item.trim()).filter(Boolean),
        constraints: parsed.data.constraints.map((item) => item.trim()).filter(Boolean),
        expectedOutput: parsed.data.expectedOutput.trim(),
        toneAndStyle: parsed.data.toneAndStyle.trim(),
        missingInformation: parsed.data.missingInformation
          .map((item) => item.trim())
          .filter(Boolean),
      };

      return Response.json(
        {
          success: true,
          mode: "ai-assisted" as const,
          fields,
          evaluatedBy: {
            id: candidate.descriptor.id,
            displayName: candidate.descriptor.displayName,
            provider: candidate.descriptor.provider,
            locality: candidate.descriptor.locality,
            tier: candidate.descriptor.tier,
          },
          attemptedModels,
          fallbackUsed: attemptedModels.length > 1,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch (error) {
      console.error(
        `L-Escanor prompt rebuild candidate failed (${candidate.descriptor.id}):`,
        error,
      );
      continue;
    }
  }

  return Response.json(
    {
      success: false,
      reason: "AI extraction failed across available models. Use local deterministic extraction.",
      attemptedModels,
    },
    { status: 502, headers: { "Cache-Control": "no-store" } },
  );
}
