export type MemoryCategory =
  | "preference"
  | "project"
  | "fact"
  | "instruction"
  | "other";

export type EscanorMemory = {
  id: string;
  content: string;
  category: MemoryCategory;
  createdAt: number;
  updatedAt: number;
};

const STORAGE_KEY = "l-escanor-memory-v1";
const MAX_MEMORIES = 500;
const MAX_CONTENT_LENGTH = 1000;

function isMemoryCategory(value: unknown): value is MemoryCategory {
  return (
    value === "preference" ||
    value === "project" ||
    value === "fact" ||
    value === "instruction" ||
    value === "other"
  );
}

function isMemory(value: unknown): value is EscanorMemory {
  if (typeof value !== "object" || value === null) return false;

  const memory = value as Record<string, unknown>;

  return (
    typeof memory["id"] === "string" &&
    typeof memory["content"] === "string" &&
    isMemoryCategory(memory["category"]) &&
    typeof memory["createdAt"] === "number" &&
    Number.isFinite(memory["createdAt"]) &&
    typeof memory["updatedAt"] === "number" &&
    Number.isFinite(memory["updatedAt"])
  );
}

function normalizeContent(content: string): string {
  return content.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Read all valid memories from browser storage.
 */
export function readMemories(): EscanorMemory[] {
  if (typeof window === "undefined") return [];

  try {
    const saved = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "[]",
    ) as unknown;

    if (!Array.isArray(saved)) return [];

    return saved.filter(isMemory).slice(0, MAX_MEMORIES);
  } catch {
    return [];
  }
}

/**
 * Persist memories independently of conversation history.
 */
export function writeMemories(memories: EscanorMemory[]): boolean {
  if (typeof window === "undefined") return false;

  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(memories.slice(0, MAX_MEMORIES)),
    );

    return true;
  } catch {
    return false;
  }
}

/**
 * Add a memory.
 * Exact normalized duplicates are not stored twice.
 */
export function addMemory(
  content: string,
  category: MemoryCategory = "other",
): EscanorMemory | null {
  const cleaned = content.trim();

  if (
    !cleaned ||
    cleaned.length > MAX_CONTENT_LENGTH ||
    !isMemoryCategory(category)
  ) {
    return null;
  }

  const memories = readMemories();
  const normalized = normalizeContent(cleaned);

  const duplicate = memories.find(
    (memory) => normalizeContent(memory.content) === normalized,
  );

  if (duplicate) return duplicate;
  if (memories.length >= MAX_MEMORIES) return null;

  const now = Date.now();

  const memory: EscanorMemory = {
    id: crypto.randomUUID(),
    content: cleaned,
    category,
    createdAt: now,
    updatedAt: now,
  };

  return writeMemories([memory, ...memories]) ? memory : null;
}

/**
 * Update an existing memory.
 */
export function updateMemory(
  id: string,
  updates: Partial<Pick<EscanorMemory, "content" | "category">>,
): EscanorMemory | null {
  const memories = readMemories();
  const existing = memories.find((memory) => memory.id === id);

  if (!existing) return null;

  const content = updates.content ?? existing.content;
  const category = updates.category ?? existing.category;
  const cleaned = content.trim();

  if (
    !cleaned ||
    cleaned.length > MAX_CONTENT_LENGTH ||
    !isMemoryCategory(category)
  ) {
    return null;
  }

  const duplicate = memories.find(
    (memory) =>
      memory.id !== id &&
      normalizeContent(memory.content) === normalizeContent(cleaned),
  );

  if (duplicate) return null;

  const updated: EscanorMemory = {
    ...existing,
    content: cleaned,
    category,
    updatedAt: Date.now(),
  };

  const next = memories.map((memory) =>
    memory.id === id ? updated : memory,
  );

  return writeMemories(next) ? updated : null;
}

/**
 * Delete a memory by ID.
 */
export function deleteMemory(id: string): boolean {
  const memories = readMemories();
  const next = memories.filter((memory) => memory.id !== id);

  if (next.length === memories.length) return false;

  return writeMemories(next);
}

/**
 * Estimate token usage approximately.
 * This is a character-based estimate, not an exact tokenizer.
 */
/**
 * Retrieve memories using deterministic relevance scoring.
 * This is keyword-based retrieval, not semantic or embedding search.
 */
export function retrieveMemories(
  query: string,
  limit = 5,
): EscanorMemory[] {
  const cleanedQuery = query.toLowerCase().trim();

  if (!cleanedQuery) return [];

  const safeLimit = Math.max(0, Math.min(20, Math.floor(limit)));

  if (safeLimit === 0) return [];

  const stopWords = new Set([
    "the", "and", "for", "with", "that",
    "this", "from", "have", "what", "when",
    "where", "how", "are", "was", "you",
    "your", "about", "can", "does", "tell",
    "please", "could", "would", "should",
  ]);

  const terms = [
    ...new Set(
      cleanedQuery
        .split(/[^a-z0-9]+/)
        .filter((term) => term.length > 1 && !stopWords.has(term)),
    ),
  ];

  if (terms.length === 0) return [];

  const queryTerms = new Set(terms);

  return readMemories()
    .map((memory) => {
      const contentTerms = memory.content
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);

      const uniqueContentTerms = new Set(contentTerms);

      let matchedTerms = 0;
      let exactMatches = 0;

      for (const term of queryTerms) {
        if (uniqueContentTerms.has(term)) {
          matchedTerms += 1;
          exactMatches += 1;
        } else if (
          [...uniqueContentTerms].some((word) => word.includes(term))
        ) {
          matchedTerms += 1;
        }
      }

      const coverage = matchedTerms / queryTerms.size;

      const categoryWeight =
        memory.category === "project" ? 1.15 :
        memory.category === "preference" ? 1.1 :
        memory.category === "fact" ? 1.05 :
        1;

      const score =
        (coverage * 10 + exactMatches * 2) * categoryWeight;

      return { memory, score, matchedTerms };
    })
    .filter((result) => result.matchedTerms > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.memory.updatedAt - a.memory.updatedAt,
    )
    .slice(0, safeLimit)
    .map((result) => result.memory);
}
export function estimateMemoryTokens(content: string): number {
  return Math.ceil(content.length / 4);
}

/**
 * Retrieve relevant memories within an approximate token budget.
 * Memories are considered in relevance order.
 */
export function retrieveMemoriesWithinBudget(
  query: string,
  maxTokens = 300,
  maxMemories = 5,
): EscanorMemory[] {
  const safeTokenBudget = Math.max(0, Math.floor(maxTokens));
  const safeMemoryLimit = Math.max(
    0,
    Math.min(5, Math.floor(maxMemories)),
  );

  if (safeTokenBudget === 0 || safeMemoryLimit === 0) {
    return [];
  }

  const candidates = retrieveMemories(query, 20);

  const selected: EscanorMemory[] = [];
  let usedTokens = 0;

  for (const memory of candidates) {
    const estimatedTokens = estimateMemoryTokens(memory.content);

    if (usedTokens + estimatedTokens > safeTokenBudget) {
      continue;
    }

    selected.push(memory);
    usedTokens += estimatedTokens;

    if (selected.length >= safeMemoryLimit) {
      break;
    }
  }

  return selected;
}