import type { UIMessage } from "ai";

import { estimateTokensHeuristic } from "./l-escanor-token-accounting";

export type ContextBudgetConfig = {
  modelContextWindow: number;
  reserveOutputTokens?: number | undefined;
  safetyMarginTokens?: number | undefined;
  recentMessagesToPreserve?: number | undefined;
};

export type ContextOptimizationStatus = "within-budget" | "optimized" | "exceeds-budget";

export type ContextOptimizationReport = {
  status: ContextOptimizationStatus;
  modelContextWindow: number;
  budgetTokens: number;
  originalEstimatedTokens: number;
  optimizedEstimatedTokens: number;
  retainedMessagesCount: number;
  summarizedMessagesCount: number;
  deduplicatedMessagesCount: number;
  preservedInstructionCount: number;
  tokensSavedEstimate: number;
  limitationReason?: string;
};

export type OptimizedContextResult = {
  messages: UIMessage[];
  report: ContextOptimizationReport;
};

const IMPORTANT_INSTRUCTION_RE =
  /\b(must|never|always|do not|don't|strict|constraint|requirement|remember|rule|important|format as|output only)\b/i;

function extractMessageText(message: UIMessage): string {
  return message.parts
    .map((part) => (part.type === "text" ? part.text : part.type === "file" ? "[image]" : ""))
    .filter(Boolean)
    .join(" ")
    .trim();
}

function estimateMessagesTokens(messages: UIMessage[]): number {
  return messages.reduce((sum, message) => {
    const text = extractMessageText(message);
    return sum + estimateTokensHeuristic(text) + 4;
  }, 0);
}

function hasImageParts(message: UIMessage): boolean {
  return message.parts.some((part) => part.type === "file" && part.mediaType.startsWith("image/"));
}

function isPinnedInstructionMessage(message: UIMessage): boolean {
  if (message.role !== "user") return false;
  const text = extractMessageText(message);
  return IMPORTANT_INSTRUCTION_RE.test(text);
}

function summarizeSegment(messages: UIMessage[], preservedConstraints: string[]): string {
  const userTopics = messages
    .filter((m) => m.role === "user")
    .map((m) => extractMessageText(m).replace(/\s+/g, " ").slice(0, 140))
    .filter(Boolean)
    .slice(-6);

  const parts: string[] = [
    `[Summarized earlier context from ${messages.length} message${messages.length === 1 ? "" : "s"} to fit model context window:]`,
  ];

  if (userTopics.length > 0) {
    parts.push(`Prior user requests: ${userTopics.join(" | ")}`);
  }

  if (preservedConstraints.length > 0) {
    parts.push(`Preserved user instructions: ${preservedConstraints.slice(0, 6).join("; ")}`);
  }

  return parts.join("\n");
}

/**
 * Checks whether a conversation + system + memory context fits the target model's context window.
 * When oversized, safely prioritizes system instructions, pinned user constraints, recent turns,
 * and image/tool context while summarizing older segments instead of blindly dropping them.
 * Never silently truncates critical latest content: reports `exceeds-budget` when irreducible.
 */
export function optimizeConversationContext(options: {
  messages: UIMessage[];
  systemPrompt: string;
  memoryContext?: string;
  budget: ContextBudgetConfig;
}): OptimizedContextResult {
  const { messages, systemPrompt, memoryContext = "", budget } = options;

  const modelContextWindow = Math.max(1024, Math.round(budget.modelContextWindow));
  const reserveOutputTokens = Math.min(
    Math.round(modelContextWindow * 0.3),
    budget.reserveOutputTokens ?? 1024,
  );
  const safetyMarginTokens = budget.safetyMarginTokens ?? 256;
  const budgetTokens = Math.max(512, modelContextWindow - reserveOutputTokens - safetyMarginTokens);
  const recentKeep = Math.max(2, budget.recentMessagesToPreserve ?? 6);

  const overheadTokens =
    estimateTokensHeuristic(systemPrompt) + estimateTokensHeuristic(memoryContext);
  const originalMessagesTokens = estimateMessagesTokens(messages);
  const originalEstimatedTokens = overheadTokens + originalMessagesTokens;

  if (originalEstimatedTokens <= budgetTokens) {
    return {
      messages,
      report: {
        status: "within-budget",
        modelContextWindow,
        budgetTokens,
        originalEstimatedTokens,
        optimizedEstimatedTokens: originalEstimatedTokens,
        retainedMessagesCount: messages.length,
        summarizedMessagesCount: 0,
        deduplicatedMessagesCount: 0,
        preservedInstructionCount: messages.filter(isPinnedInstructionMessage).length,
        tokensSavedEstimate: 0,
      },
    };
  }

  // Step 1: Deduplicate repeated older messages outside the most recent turns
  const tailStart = Math.max(0, messages.length - recentKeep);
  const olderSegment = messages.slice(0, tailStart);
  const recentSegment = messages.slice(tailStart);

  const seenOlder = new Set<string>();
  const dedupedOlder: UIMessage[] = [];
  let deduplicatedMessagesCount = 0;

  for (const msg of olderSegment) {
    const normalized = `${msg.role}:${extractMessageText(msg).toLowerCase().replace(/\s+/g, " ")}`;
    if (seenOlder.has(normalized) && !hasImageParts(msg)) {
      deduplicatedMessagesCount += 1;
      continue;
    }
    seenOlder.add(normalized);
    dedupedOlder.push(msg);
  }

  // Extract explicit constraints/instructions from older user turns so they are never lost
  const preservedConstraints = dedupedOlder
    .filter(isPinnedInstructionMessage)
    .map((m) => extractMessageText(m).replace(/\s+/g, " ").slice(0, 220));

  const preservedInstructionCount =
    preservedConstraints.length + recentSegment.filter(isPinnedInstructionMessage).length;

  let workingOlder = [...dedupedOlder];
  let summarizedMessagesCount = 0;
  let candidateMessages: UIMessage[] = [...workingOlder, ...recentSegment];

  // Step 2: Progressively summarize oldest non-recent chunk if still over budget
  if (
    overheadTokens + estimateMessagesTokens(candidateMessages) > budgetTokens &&
    workingOlder.length > 0
  ) {
    const summaryText = summarizeSegment(workingOlder, preservedConstraints);
    const summaryMessage: UIMessage = {
      id: "context-summary-older",
      role: "assistant",
      parts: [{ type: "text", text: summaryText }],
    };
    summarizedMessagesCount = workingOlder.length;
    workingOlder = [];
    candidateMessages = [summaryMessage, ...recentSegment];
  }

  // Step 3: If recentSegment + summary still slightly exceeds, trim middle non-latest non-instruction turns safely
  if (
    overheadTokens + estimateMessagesTokens(candidateMessages) > budgetTokens &&
    candidateMessages.length > 2
  ) {
    const latestMessage = candidateMessages[candidateMessages.length - 1]!;
    const pinnedRecent = candidateMessages
      .slice(0, -1)
      .filter(
        (m) =>
          m.id === "context-summary-older" || isPinnedInstructionMessage(m) || hasImageParts(m),
      );

    candidateMessages = [...pinnedRecent, latestMessage];
    while (
      overheadTokens + estimateMessagesTokens(candidateMessages) > budgetTokens &&
      candidateMessages.length > 1
    ) {
      // Remove oldest non-latest item while strictly keeping the latest user message
      const dropped = candidateMessages.shift();
      if (dropped && dropped.id !== "context-summary-older") {
        summarizedMessagesCount += 1;
      }
    }
  }

  const optimizedEstimatedTokens = overheadTokens + estimateMessagesTokens(candidateMessages);
  const tokensSavedEstimate = Math.max(0, originalEstimatedTokens - optimizedEstimatedTokens);

  if (optimizedEstimatedTokens > budgetTokens) {
    return {
      messages: candidateMessages,
      report: {
        status: "exceeds-budget",
        modelContextWindow,
        budgetTokens,
        originalEstimatedTokens,
        optimizedEstimatedTokens,
        retainedMessagesCount: candidateMessages.length,
        summarizedMessagesCount,
        deduplicatedMessagesCount,
        preservedInstructionCount,
        tokensSavedEstimate,
        limitationReason: `Estimated context (~${optimizedEstimatedTokens} heuristic tokens including system/memories) exceeds the selected model's safe input budget (~${budgetTokens} of ${modelContextWindow} context window). Shorten the current prompt or choose a larger-context model.`,
      },
    };
  }

  return {
    messages: candidateMessages,
    report: {
      status: "optimized",
      modelContextWindow,
      budgetTokens,
      originalEstimatedTokens,
      optimizedEstimatedTokens,
      retainedMessagesCount: candidateMessages.length,
      summarizedMessagesCount,
      deduplicatedMessagesCount,
      preservedInstructionCount,
      tokensSavedEstimate,
    },
  };
}
