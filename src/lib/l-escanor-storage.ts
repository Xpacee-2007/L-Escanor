import type { EscanorMessage, EscanorThread } from "./l-escanor-types";

const STORAGE_KEY = "l-escanor-threads-v1";
const MAX_THREADS = 100;
const MAX_MESSAGES_PER_THREAD = 100;

function isStoredThread(value: unknown): value is EscanorThread {
  if (typeof value !== "object" || value === null) return false;

  const thread = value as Record<string, unknown>;

  return (
    typeof thread["id"] === "string" &&
    thread["id"].length > 0 &&
    typeof thread["title"] === "string" &&
    typeof thread["updatedAt"] === "number" &&
    Number.isFinite(thread["updatedAt"]) &&
    Array.isArray(thread["messages"])
  );
}

export function readThreads(): EscanorThread[] {
  if (typeof window === "undefined") return [];

  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]") as unknown;

    if (!Array.isArray(saved)) return [];

    return saved
      .filter(isStoredThread)
      .slice(0, MAX_THREADS)
      .map((thread) => ({
        ...thread,
        messages: thread.messages.slice(-MAX_MESSAGES_PER_THREAD),
      }));
  } catch {
    return [];
  }
}

/** Returns false when browser storage is unavailable or full. */
export function writeThreads(threads: EscanorThread[]): boolean {
  if (typeof window === "undefined") return false;

  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        threads.slice(0, MAX_THREADS).map((thread) => ({
          ...thread,
          messages: thread.messages.slice(-MAX_MESSAGES_PER_THREAD),
        })),
      ),
    );
    return true;
  } catch {
    return false;
  }
}

export function createThread(): EscanorThread {
  return {
    id: crypto.randomUUID(),
    title: "Untitled decree",
    updatedAt: Date.now(),
    messages: [],
  };
}

export function updateThreadMessages(id: string, messages: EscanorMessage[]): EscanorThread[] {
  const threads = readThreads();

  // Browser storage is not suitable for multi-megabyte data URLs. Keep a clear
  // history marker rather than saving an unusable blank image part.
  const persistedMessages = messages.slice(-MAX_MESSAGES_PER_THREAD).map((message) => ({
    ...message,
    parts: message.parts.flatMap((part) =>
      part.type === "file" && part.mediaType.startsWith("image/")
        ? [{ type: "text" as const, text: "[Image attachment unavailable after reload]" }]
        : [part],
    ),
  }));

  const current = threads.find((thread) => thread.id === id);
  const firstText = messages
    .find((message) => message.role === "user")
    ?.parts.find((part) => part.type === "text")?.text;

  const next = current
    ? threads.map((thread) =>
        thread.id === id
          ? {
              ...thread,
              messages: persistedMessages,
              updatedAt: Date.now(),
              title:
                thread.title === "Untitled decree" && firstText
                  ? firstText.slice(0, 42)
                  : thread.title,
            }
          : thread,
      )
    : [
        {
          id,
          title: firstText?.slice(0, 42) || "Untitled decree",
          updatedAt: Date.now(),
          messages: persistedMessages,
        },
        ...threads,
      ];

  writeThreads(next);
  return next;
}

export function renameThread(id: string, title: string): EscanorThread[] {
  const cleaned = title.trim().slice(0, 80);
  const threads = readThreads();
  if (!cleaned) return threads;

  const next = threads.map((thread) => (thread.id === id ? { ...thread, title: cleaned } : thread));
  writeThreads(next);
  return next;
}
