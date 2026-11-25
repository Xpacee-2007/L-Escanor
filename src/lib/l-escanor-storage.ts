import type { EscanorMessage, EscanorThread } from "./l-escanor-types";

const STORAGE_KEY = "l-escanor-threads-v1";

export function readThreads(): EscanorThread[] {
  if (typeof window === "undefined") return [];
  try {
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]") as EscanorThread[];
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export function writeThreads(threads: EscanorThread[]) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(threads));
}

export function createThread(): EscanorThread {
  return { id: crypto.randomUUID(), title: "Untitled decree", updatedAt: Date.now(), messages: [] };
}

export function updateThreadMessages(id: string, messages: EscanorMessage[]) {
  const threads = readThreads();

  // Do not persist large image data URLs in localStorage.
  const persistedMessages = messages.map((message) => ({
    ...message,
    parts: message.parts.map((part) =>
      part.type === "file" && part.mediaType.startsWith("image/")
        ? { ...part, url: "" }
        : part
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
          : thread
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