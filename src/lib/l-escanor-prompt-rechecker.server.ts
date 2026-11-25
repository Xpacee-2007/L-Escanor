
import { generateText, Output } from "ai";
import { ollama } from "ai-sdk-ollama";
import { z } from "zod";

const PromptRecheckSchema = z.object({
  needsImprovement: z.boolean(),
  issues: z.array(z.string()).max(8),
  improvedPrompt: z.string().max(10000),
  needsClarification: z.boolean(),
  clarificationQuestion: z.string().max(1000),
});

const MAX_PROMPT_LENGTH = 10000;

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function correctBasicText(text: string): string {
  return text
    .replace(/[ \t]+/g, " ")
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/([.!?])([A-Za-z])/g, "$1 $2")
    .trim()
    .replace(/^([a-z])/, (match) => match.toUpperCase());
}

export async function handlePromptRecheck(request: Request) {
  if (request.method !== "POST") {
    return Response.json(
      { success: false, reason: "Method not allowed." },
      { status: 405 },
    );
  }

  let body: { prompt?: unknown };

  try {
    body = await request.json();
  } catch {
    return Response.json(
      { success: false, reason: "Invalid JSON request." },
      { status: 400 },
    );
  }

  if (
    typeof body.prompt !== "string" ||
    !body.prompt.trim() ||
    body.prompt.length > MAX_PROMPT_LENGTH
  ) {
    return Response.json(
      { success: false, reason: "Invalid prompt." },
      { status: 400 },
    );
  }

  const originalPrompt = body.prompt.trim();
const normalizedPrompt = correctBasicText(originalPrompt);

  try {
    const { output } = await generateText({
      model: ollama("qwen2.5:7b", {
        options: {
          temperature: 0.1,
          num_ctx: 4096,
        },
      }),
      output: Output.object({
        schema: PromptRecheckSchema,
        name: "prompt_recheck",
        description: "A validated analysis and improvement of the user's prompt.",
      }),
      system: `You are L-Escanor's Prompt Rechecker.

Analyze the user's prompt and improve it only when a genuine improvement is needed.

Rules:
- Preserve the user's original intent, language, names, numbers, constraints and requested output format.
- Always correct clear grammar, spelling, capitalization and punctuation errors, even when the user's intent is understandable.
- Improve vague or poorly structured wording when doing so makes the prompt more effective.
- Do not change wording that is already clear, correct and effective merely for stylistic preference.
- Never add requirements, details or context that the user did not request.
- Prefer concise rewrites that preserve the complete original intent.
- Do not expand a prompt just to make it sound more professional.
- Do not request medical information or other personal details unless explicitly necessary for the user's stated task.
- If a rewrite would use more tokens, only do so when the extra wording provides a meaningful improvement in clarity or completeness.
- If essential information is missing, set needsClarification to true and ask one concise question.
- When clarification is required, do not invent an answer or assume missing details.
- Do not penalize a prompt merely for being short or conversational. However, correct genuine language errors regardless of prompt length.
- If the prompt is already clear and effective, set needsImprovement to false and return it unchanged.
- Keep improvedPrompt usable as a standalone prompt.
- Return an empty clarificationQuestion when clarification is not needed.`,
     prompt: `Analyze this prompt. The text may already have basic spacing and capitalization corrections. Preserve its intent and improve only what genuinely needs improvement.\n\nOriginal prompt:\n${originalPrompt}\n\nNormalized prompt:\n${normalizedPrompt}`,
      maxOutputTokens: 1200,
    });

    if (!output) {
      return Response.json(
        { success: false, reason: "The rechecker could not produce a valid structured result." },
        { status: 502 },
      );
    }

    const result = PromptRecheckSchema.safeParse(output);

    if (!result.success) {
      return Response.json(
        { success: false, reason: "The rechecker returned an invalid result." },
        { status: 502 },
      );
    }

    const data = result.data;

    if (
      data.needsClarification &&
      !data.clarificationQuestion.trim()
    ) {
      return Response.json(
        { success: false, reason: "The rechecker did not provide its clarification question." },
        { status: 502 },
      );
    }

  const improvedPrompt = data.needsClarification
  ? originalPrompt
  : data.needsImprovement
    ? data.improvedPrompt.trim()
    : normalizedPrompt;

    if (!improvedPrompt) {
      return Response.json(
        { success: false, reason: "The rechecker returned an empty prompt." },
        { status: 502 },
      );
    }

    const originalEstimatedTokens = estimateTokens(originalPrompt);
    const improvedEstimatedTokens = estimateTokens(improvedPrompt);

    return Response.json(
      {
        success: true,
        originalPrompt,
        improvedPrompt,
        needsImprovement: data.needsImprovement,
        issues: data.issues,
        needsClarification: data.needsClarification,
        clarificationQuestion: data.clarificationQuestion,
        originalEstimatedTokens,
        improvedEstimatedTokens,
        estimatedTokenSavings:
          originalEstimatedTokens - improvedEstimatedTokens,
        modelRecommendation: "Qwen 2.5 7B (local)",
        recommendationReason:
          "Qwen 2.5 7B is the currently configured local text model. Other providers have not yet been evaluated by this implementation.",
      },
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    console.error("L-Escanor prompt recheck error:", error);

    return Response.json(
      {
        success: false,
        reason:
          "Prompt rechecking failed. Check Ollama and Qwen 2.5 7B availability.",
      },
      { status: 500 },
    );
  }
}
