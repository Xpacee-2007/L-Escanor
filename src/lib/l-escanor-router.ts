import type { EscanorMessage, RouteMetadata } from "./l-escanor-types";

type Unit = {
  dimension: "length" | "mass";
  baseFactor: number;
  symbol: string;
};

const UNITS: Record<string, Unit> = {
  km: { dimension: "length", baseFactor: 1000, symbol: "km" },
  kilometer: { dimension: "length", baseFactor: 1000, symbol: "km" },
  kilometers: { dimension: "length", baseFactor: 1000, symbol: "km" },
  m: { dimension: "length", baseFactor: 1, symbol: "m" },
  meter: { dimension: "length", baseFactor: 1, symbol: "m" },
  meters: { dimension: "length", baseFactor: 1, symbol: "m" },
  cm: { dimension: "length", baseFactor: 0.01, symbol: "cm" },
  centimeter: { dimension: "length", baseFactor: 0.01, symbol: "cm" },
  centimeters: { dimension: "length", baseFactor: 0.01, symbol: "cm" },
  kg: { dimension: "mass", baseFactor: 1000, symbol: "kg" },
  kilogram: { dimension: "mass", baseFactor: 1000, symbol: "kg" },
  kilograms: { dimension: "mass", baseFactor: 1000, symbol: "kg" },
  g: { dimension: "mass", baseFactor: 1, symbol: "g" },
  gram: { dimension: "mass", baseFactor: 1, symbol: "g" },
  grams: { dimension: "mass", baseFactor: 1, symbol: "g" },
};

function safeArithmetic(input: string): number | null {
  const expression = input
    .trim()
    .replace(/^(?:what\s+is|calculate|compute)\s+/i, "")
    .replace(/\?+$/, "")
    .trim();

  if (!expression || expression.length > 200) return null;

  // Accept only numbers, decimal points, arithmetic operators and parentheses.
  // Tokenization must consume the entire expression.
  const tokens: string[] = [];
  const tokenPattern = /\s*(\d+(?:\.\d*)?|\.\d+|[()+\-*/%])\s*/gy;
  let position = 0;

  while (position < expression.length) {
    tokenPattern.lastIndex = position;
    const match = tokenPattern.exec(expression);
    if (!match || match.index !== position) return null;

    tokens.push(match[1]!);
    position = tokenPattern.lastIndex;
  }

  if (tokens.length === 0 || tokens.length > 100) return null;

  let index = 0;

  function parseExpression(): number {
    let value = parseTerm();

    while (tokens[index] === "+" || tokens[index] === "-") {
      const operator = tokens[index++]!;
      const right = parseTerm();
      value = operator === "+" ? value + right : value - right;
    }

    return value;
  }

  function parseTerm(): number {
    let value = parseUnary();

    while (tokens[index] === "*" || tokens[index] === "/") {
      const operator = tokens[index++]!;
      const right = parseUnary();

      if (operator === "/" && right === 0) {
        throw new Error("Division by zero");
      }

      value = operator === "*" ? value * right : value / right;
    }

    return value;
  }

  function parseUnary(): number {
    if (tokens[index] === "+") {
      index++;
      return parseUnary();
    }

    if (tokens[index] === "-") {
      index++;
      return -parseUnary();
    }

    return parsePrimary();
  }

  function parsePrimary(): number {
    const token = tokens[index];

    if (token === "(") {
      index++;
      const value = parseExpression();

      if (tokens[index] !== ")") {
        throw new Error("Missing closing parenthesis");
      }

      index++;
      return parsePercentage(value);
    }

    if (!token || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(token)) {
      throw new Error("Expected a number");
    }

    index++;
    return parsePercentage(Number(token));
  }

  function parsePercentage(value: number): number {
    let result = value;

    while (tokens[index] === "%") {
      index++;
      result /= 100;
    }

    return result;
  }

  try {
    const result = parseExpression();

    if (index !== tokens.length || !Number.isFinite(result)) {
      return null;
    }

    return result;
  } catch {
    return null;
  }
}

function resolveConversion(prompt: string): { value: number; unit: string } | null {
  const match = prompt
    .trim()
    .match(
      /^(?:convert\s+)?(\d+(?:\.\d*)?|\.\d+)\s*(km|kilometers?|m|meters?|cm|centimeters?|kg|kilograms?|g|grams?)\s+(?:to|in)\s*(km|kilometers?|m|meters?|cm|centimeters?|kg|kilograms?|g|grams?)\s*[?.]?$/i,
    );

  if (!match) return null;

  const amount = Number(match[1]);
  const sourceName = match[2]?.toLowerCase();
  const targetName = match[3]?.toLowerCase();

  if (!Number.isFinite(amount) || !sourceName || !targetName) {
    return null;
  }

  const source = UNITS[sourceName];
  const target = UNITS[targetName];

  if (!source || !target || source.dimension !== target.dimension) {
    return null;
  }

  const value = (amount * source.baseFactor) / target.baseFactor;

  if (!Number.isFinite(value)) return null;

  return { value, unit: target.symbol };
}

function formatNumber(value: number): string {
  return Number(value.toPrecision(12)).toLocaleString();
}

function makeMetadata(started: number, prompt: string, answer: string): RouteMetadata {
  // Rough text-token estimate only; not a measured model-token saving.
  const estimatedTokens = Math.ceil((prompt.length + answer.length) / 4);

  return {
    level: "L0",
    path: "Deterministic",

    latencyMs: Math.max(1, Math.round(performance.now() - started)),
    tokensAvoided: estimatedTokens,
    tokenUsageSource: "estimated",
  };
}

export function resolveLocally(prompt: string): { text: string; metadata: RouteMetadata } | null {
  const started = performance.now();

  const conversion = resolveConversion(prompt);

  if (conversion) {
    const answer = `**${formatNumber(conversion.value)} ${conversion.unit}**`;
    return {
      text: `${answer}\n\nNo vast intelligence was needed—only certainty. Naturally, I supplied it.`,
      metadata: makeMetadata(started, prompt, answer),
    };
  }

  const arithmetic = safeArithmetic(prompt);

  if (arithmetic !== null) {
    const answer = `**${formatNumber(arithmetic)}**`;

    return {
      text: `${answer}\n\nA calculation so clear required no lesser mind to intervene. The answer stands in full daylight.`,
      metadata: makeMetadata(started, prompt, answer),
    };
  }

  return null;
}

export function makeLocalMessages(
  prompt: string,
  result: NonNullable<ReturnType<typeof resolveLocally>>,
): EscanorMessage[] {
  return [
    {
      id: crypto.randomUUID(),
      role: "user",
      parts: [{ type: "text", text: prompt }],
    },
    {
      id: crypto.randomUUID(),
      role: "assistant",
      metadata: result.metadata,
      parts: [{ type: "text", text: result.text }],
    },
  ];
}
