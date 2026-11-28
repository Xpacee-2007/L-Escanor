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

export async function handlePromptRecheck(request: Request) {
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

  const body = rawBody as { prompt?: unknown };

  if (
    typeof body.prompt !== "string" ||
    !body.prompt.trim() ||
    body.prompt.trim().length > MAX_PROMPT_LENGTH
  ) {
    return Response.json({ success: false, reason: "Invalid prompt." }, { status: 400 });
  }

  const originalPrompt = body.prompt.trim();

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
      prompt: `Analyze the original prompt below. Preserve technical names, filenames, URLs, code, formatting and the user's intent. Improve only genuine language or prompt-quality issues.

${originalPrompt}`,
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
    const clarificationQuestion = data.needsClarification ? data.clarificationQuestion.trim() : "";

    if (data.needsClarification && !clarificationQuestion) {
      return Response.json(
        { success: false, reason: "The rechecker did not provide its clarification question." },
        { status: 502 },
      );
    }

    const improvedPrompt = data.needsClarification
      ? originalPrompt
      : data.needsImprovement
        ? data.improvedPrompt.trim()
        : originalPrompt;

    if (!improvedPrompt) {
      return Response.json(
        { success: false, reason: "The rechecker returned an empty prompt." },
        { status: 502 },
      );
    }

    const issues = data.issues.map((issue) => issue.trim()).filter(Boolean);
    const needsImprovement =
      !data.needsClarification && data.needsImprovement && improvedPrompt !== originalPrompt;

    const originalEstimatedTokens = estimateTokens(originalPrompt);
    const improvedEstimatedTokens = estimateTokens(improvedPrompt);

    return Response.json(
      {
        success: true,
        originalPrompt,
        improvedPrompt,
        needsImprovement,
        issues,
        needsClarification: data.needsClarification,
        clarificationQuestion,
        originalEstimatedTokens,
        improvedEstimatedTokens,
        estimatedTokenSavings: originalEstimatedTokens - improvedEstimatedTokens,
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
        reason: "Prompt rechecking failed. Check Ollama and Qwen 2.5 7B availability.",
      },
      { status: 500 },
    );
  }
}
