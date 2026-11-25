
export type TaskType =
  | "arithmetic"
  | "unit-conversion"
  | "coding"
  | "writing"
  | "reasoning"
  | "general";

export type TaskComplexity = "low" | "medium" | "high";

export type RouteDecision = {
  task: TaskType;
  target: "local-deterministic" | "local-llm";
  reason: string;
  complexity: TaskComplexity;
  estimatedInputTokens: number;
  routingConfidence: number;
};

export function classifyTask(prompt: string): TaskType {
  const text = prompt.trim().toLowerCase();

  if (
    /\b(convert|conversion)\b/i.test(text) &&
    /\b(km|kilometers?|m|meters?|cm|centimeters?|kg|kilograms?|g|grams?)\b/i.test(text)
  ) {
    return "unit-conversion";
  }

  if (
    /^(?:(?:what is|calculate|compute)\s+)?[\d\s.+\-*/()%]+[?!.]*$/i.test(text) &&
    /\d/.test(text)
  ) {
    return "arithmetic";
  }
if (
    /\b(code|coding|debug|debugging|program|programming|function|typescript|javascript|python|compile|compiler|stack trace|runtime error|syntax error|crash|exception|bug|variable|api)\b/i.test(text)
  ) {
    return "coding";
  }
  if (
    /\b(compare|comparison|comparisons|analyze|analysis|analyse|evaluate|evaluation|trade-off|tradeoffs|prove|derive|reason|reasoning|discuss|assess|contrast|advantages|disadvantages)\b/i.test(text) ||
    (/\b(explain|why)\b/i.test(text) &&
      /\b(why|cause|causes|reason|reasons|failure|fails|effect|effects|impact|difference|differences|algorithm|architecture|mechanism)\b/i.test(text))
  ) {
    return "reasoning";
  }

  

  if (
    /\b(write|rewrite|draft|summarize|proofread|email|essay|story)\b/i.test(text)
  ) {
    return "writing";
  }

  return "general";
}

export function estimateRoutingConfidence(
  prompt: string,
  task: TaskType = classifyTask(prompt),
): number {
  const text = prompt.trim();

  if (!text) return 0;

  // Exact arithmetic expressions are relatively easy to classify.
  if (
    task === "arithmetic" &&
    /^[\d\s.+\-*/()%]+[?!.]*$/.test(text)
  ) {
    return 0.98;
  }

    // Higher confidence when a conversion includes a destination unit.
  if (
    task === "unit-conversion" &&
    /\b(to|into|in)\b/i.test(text) &&
    /\b(km|kilometers?|m|meters?|cm|centimeters?|kg|kilograms?|g|grams?)\b/i.test(text)
  ) {
    return 0.95;
  }

  // Keyword-based categories are less certain.
  const signals: Record<TaskType, RegExp> = {
    arithmetic: /\b(calculate|compute|what is)\b/i,
    "unit-conversion": /\b(convert|conversion)\b/i,
    coding:
      /\b(code|coding|debug|program|python|javascript|typescript|bug|api)\b/i,
    writing:
      /\b(write|rewrite|draft|summarize|proofread|email|essay|story)\b/i,
    reasoning:
      /\b(compare|analyze|analyse|evaluate|prove|derive|reason|discuss|explain|why|how)\b/i,
    general: /./,
  };

  if (task === "general") return 0.45;
  if (task === "unit-conversion") return 0.6;
  return signals[task].test(text) ? 0.8 : 0.6;
}

export function estimateInputTokens(prompt: string): number {
  return Math.ceil(prompt.length / 4);
}

export function estimateComplexity(
  prompt: string,
  task: TaskType = classifyTask(prompt),
): TaskComplexity {
  const text = prompt.trim();
  const words = text.split(/\s+/).filter(Boolean).length;

  const highComplexitySignals =
    /\b(step[- ]by[- ]step|in[- ]depth|comprehensive|prove|derive|architecture|compare and evaluate|multiple constraints)\b/i.test(text);

  const mediumComplexitySignals =
    /\b(explain|why|how|compare|analyze|analyse|debug|implement|design)\b/i.test(text);

  if (highComplexitySignals || words > 100) {
    return "high";
  }

  if (
    mediumComplexitySignals ||
    words > 25 ||
    task === "coding" ||
    task === "reasoning"
  ) {
    return "medium";
  }

  return "low";
}


  
export function chooseRoute(prompt: string): RouteDecision {
  const task = classifyTask(prompt);
  const complexity = estimateComplexity(prompt, task);
  const estimatedInputTokens = estimateInputTokens(prompt);
  const routingConfidence = estimateRoutingConfidence(prompt, task);

  if (
    (task === "arithmetic" || task === "unit-conversion") &&
    routingConfidence >= 0.8
  ) {
    return {
      task,
      target: "local-deterministic",
      reason:
        "Suitable for deterministic processing; the existing solver must confirm it can solve the request.",
      complexity,
      estimatedInputTokens,
      routingConfidence,
    };
  }

  let reason: string;

  switch (task) {
    case "arithmetic":
    case "unit-conversion":
      reason =
        `Low-confidence ${task} classification; using language-model processing for safer interpretation. Qwen is the configured model.`;
      break;

    case "coding":
      reason =
        "Coding task requires language-model processing; Qwen is the configured model.";
      break;

    case "writing":
      reason =
        "Writing task requires language-model processing; Qwen is the configured model.";
      break;

    case "reasoning":
      reason =
        complexity === "high"
          ? "High-complexity reasoning requires language-model processing; Qwen is the configured model."
          : "Reasoning task requires language-model processing; Qwen is the configured model.";
      break;

    default:
      reason =
        "General task requires language-model processing; Qwen is the configured model.";
  }

  return {
    task,
    target: "local-llm",
    reason,
    complexity,
    estimatedInputTokens,
    routingConfidence,
  };
}

