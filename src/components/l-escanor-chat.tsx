import { useChat } from "@ai-sdk/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { DefaultChatTransport, type FileUIPart } from "ai";
import {
  Activity,
  Brain,
  ChevronLeft,
  Copy,
  Menu,
  Mic,
  MicOff,
  MoreHorizontal,
  Plus,
  ShieldCheck,
  Sun,
  Trash2,
  WandSparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import emblem from "@/assets/l-escanor-emblem.png";
import { Conversation, ConversationContent, ConversationScrollButton } from "@/components/ai-elements/conversation";
import { Message, MessageAction, MessageActions, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import {
  PromptInput,
  PromptInputProvider,
  PromptInputActionAddAttachments,
  PromptInputActionMenu,
  PromptInputActionMenuContent,
  PromptInputActionMenuTrigger,
  PromptInputButton,
  PromptInputFooter,
    PromptInputSubmit,
  PromptInputTextarea,
  usePromptInputAttachments,
  usePromptInputController,
} from "@/components/ai-elements/prompt-input";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { resolveLocally } from "@/lib/l-escanor-router";
import { speakEscanor, stopEscanorSpeech } from "@/lib/l-escanor-voice";
import { recordPerformance } from "../lib/l-escanor-performance";
import { chooseRoute } from "@/lib/l-escanor-policy";
import { retrieveMemoriesWithinBudget } from "@/lib/l-escanor-memory";
import { createThread, readThreads, updateThreadMessages, writeThreads } from "@/lib/l-escanor-storage";
import type { EscanorMessage, EscanorThread, RouteMetadata } from "@/lib/l-escanor-types";

const examples = ["Explain quantum computing simply", "Convert 12 km to meters", "Design a 7-day study plan"];
const VOICE_SAMPLE =
  "I am L-Escanor. I do not rush decisions. I analyse, calculate, and act with precision.";

const VOICE_STYLES = [
  { name: "Deep cinematic", pitch: 0.65, rate: 0.82 },
  { name: "Tactical commander", pitch: 0.82, rate: 0.95 },
  { name: "Regal sovereign", pitch: 0.72, rate: 0.88 },
] as const;

function speakVoiceStyle(style: (typeof VOICE_STYLES)[number]) {
  if (
    !speakEscanor(VOICE_SAMPLE, {
      pitch: style.pitch,
      rate: style.rate,
    })
  ) {
    toast.error("Speech output is not supported in this browser.");
  }
}
 type PendingApproval= {
  approvalId: string;
  tool: string;
  expiresAt: number;
  prompt: string;
};
type SpeechRecognitionResultLike = {
  isFinal: boolean;
  0: { transcript: string };
};

type SpeechRecognitionEventLike = {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
};

type SpeechRecognitionErrorEventLike = {
  error: string;
};

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type SpeechRecognitionWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};
function ThreadList({ activeId, threads, onNew, onDelete }: { activeId: string; threads: EscanorThread[]; onNew: () => void; onDelete: (id: string) => void }) {
  return (
    <aside className="flex h-full min-h-0 w-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-20 items-center gap-3 border-b border-sidebar-border px-5">
        <img src={emblem} alt="L-Escanor lion sun emblem" width={1024} height={1024} className="size-11 object-contain" />
        <div className="min-w-0">
          <p className="font-display text-xl font-extrabold">L-ESCANOR</p>
          <p className="text-[10px] font-bold tracking-[0.18em] text-sidebar-muted">MINIMUM. SUFFICIENT. SUPREME.</p>
        </div>
      </div>
      <div className="space-y-2 p-4">
  <Button onClick={onNew} className="w-full justify-start" variant="solar">
    <Plus /> New decree
  </Button>
  <Button asChild variant="outline" className="w-full justify-start">
    <Link to="/performance">
      <Activity className="mr-2 size-4" /> Performance
    </Link>
  </Button>
  <Button asChild variant="outline" className="w-full justify-start">
  <Link to="/memory">
    <Brain className="mr-2 size-4" /> Memory Vault
  </Link>
</Button>
</div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        <p className="px-2 pb-2 text-[10px] font-bold tracking-[0.18em] text-sidebar-muted">YOUR AUDIENCES</p>
        <div className="space-y-1">
          {threads.sort((a, b) => b.updatedAt - a.updatedAt).map((thread) => (
            <div key={thread.id} className={`group flex items-center rounded-md ${thread.id === activeId ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-sidebar-muted hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"}`}>
              <Link to="/chat/$threadId" params={{ threadId: thread.id }} className="min-w-0 flex-1 px-3 py-2.5 text-sm font-medium"><span className="block truncate">{thread.title}</span></Link>
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button aria-label={`Options for ${thread.title}`} variant="ghost" size="icon" className="mr-1 size-7 opacity-70 md:opacity-0 md:group-hover:opacity-100"><MoreHorizontal /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end"><DropdownMenuItem onClick={() => onDelete(thread.id)} className="text-destructive"><Trash2 /> Delete</DropdownMenuItem></DropdownMenuContent>
              </DropdownMenu>
            </div>
          ))}
        </div>
      </div>
      <div className="border-t border-sidebar-border p-4 text-xs text-sidebar-muted"><span className="inline-flex items-center gap-2"><ShieldCheck className="size-3.5 text-solar" /> History remains in this browser</span></div>
    </aside>
  );
}
function PromptInputImagePreviews() {
  const { files, remove } = usePromptInputAttachments();

  if (files.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-3 px-3 pt-3">
      {files.map((file) => (
        <div
          key={file.id}
          className="relative size-20 overflow-hidden rounded-lg border border-border bg-muted"
        >
          <img
            src={file.url}
            alt={file.filename || "Attached image"}
            className="size-full object-cover"
          />

          <button
            type="button"
            aria-label="Remove attached image"
            onClick={() => remove(file.id)}
            className="absolute right-1 top-1 rounded-full bg-background/90 p-1 text-foreground shadow"
          >
            <X className="size-3" />
          </button>
        </div>
      ))}
    </div>
  );
}

function RoutingBadge({ metadata }: { metadata?: RouteMetadata }) {
  if (!metadata) return null;

  return (
    <div className="mt-3 flex flex-wrap gap-2 text-[10px] font-bold tracking-[0.12em] text-muted-foreground">
      <span className="route-chip">{metadata.level} · {metadata.path}</span>
      <span className="route-chip">{metadata.latencyMs}MS</span>

      {metadata.task && (
        <span className="route-chip">TASK: {metadata.task}</span>
      )}

      {metadata.complexity && (
        <span className="route-chip">COMPLEXITY: {metadata.complexity}</span>
      )}

      {metadata.estimatedInputTokens !== undefined && (
        <span className="route-chip">
          ~{metadata.estimatedInputTokens} EST. INPUT TOKENS
        </span>
      )}

      {metadata.routeReason && (
        <span className="route-chip">{metadata.routeReason}</span>
      )}

      {metadata.tokensAvoided > 0 && (
        <span className="route-chip">
          ~{metadata.tokensAvoided} EST. TOKENS AVOIDED
        </span>
      )}
    </div>
  );
}

function ChatPanelContent({
  thread,
  onPersist,
  onOpenMenu,
}: {
  thread: EscanorThread;
  onPersist: (messages: EscanorMessage[]) => void;
  onOpenMenu: () => void;
}) {
 const promptController = usePromptInputController();
const inputRef = useRef<HTMLTextAreaElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
const speechBaseTextRef = useRef("");
const [isListening, setIsListening] = useState(false);
const [builderOpen, setBuilderOpen] = useState(false);
const [builderDraft, setBuilderDraft] = useState("");
const toggleVoiceInput = useCallback(() => {
  console.log("MIC BUTTON CLICKED");
  if (recognitionRef.current) {
    recognitionRef.current.stop();
    return;
  }
  

  const speechWindow = window as SpeechRecognitionWindow;
  const SpeechRecognition =
    speechWindow.SpeechRecognition ??
    speechWindow.webkitSpeechRecognition;

  if (!SpeechRecognition) {
    toast.error("Voice input is not supported. Try Chrome or Edge.");
    return;
  }

  const recognition = new SpeechRecognition();

  recognition.lang = navigator.language || "en-US";
  recognition.continuous = true;
  recognition.interimResults = true;

  speechBaseTextRef.current = promptController.textInput.value.trim();

  recognition.onresult = (event) => {
  let transcript = "";

  for (let i = 0; i < event.results.length; i++) {
    transcript += event.results[i]?.[0]?.transcript ?? "";
  }

  // Correct common recognition variations of the project name.
  transcript = transcript.replace(
  /\b(?:l\s*[- ]?\s*(?:escanor|scanner|scanor)|(?:lee|le|les|less)\s*[- ]?\s*escanor)\b/gi,
  "L-Escanor",
);

  const baseText = speechBaseTextRef.current;
promptController.textInput.setInput(
  baseText
    ? `${baseText} ${transcript}`.trim()
    : transcript.trim()
);
};
  recognition.onerror = (event) => {
    setIsListening(false);
    recognitionRef.current = null;

    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      toast.error("Microphone permission was denied.");
    } else if (event.error === "network") {
      toast.error("Speech recognition network error.");
    } else if (event.error !== "no-speech") {
      toast.error(`Voice input error: ${event.error}`);
    }
  };

  recognition.onend = () => {
    setIsListening(false);
    recognitionRef.current = null;
  };

  recognitionRef.current = recognition;

  try {
    recognition.start();
    setIsListening(true);
  } catch {
    recognitionRef.current = null;
    setIsListening(false);
    toast.error("Could not start voice recognition.");
  }
}, [promptController]);

useEffect(() => {
  return () => {
    recognitionRef.current?.abort();
    recognitionRef.current = null;
  };
}, []);

const requestStartedAt = useRef<number | null>(null);
const requestRoutingMetadata = useRef<{
  task: RouteMetadata["task"];
  complexity: RouteMetadata["complexity"];
  estimatedInputTokens: number;
  routeReason: string;
} | null>(null);
  const requestWasFallback = useRef(false);
const requestWasVision = useRef(false);
  const [localMessages, setLocalMessages] = useState<EscanorMessage[]>(thread.messages);
  const [agentBusy, setAgentBusy] = useState(false);
  const [pendingApproval, setPendingApproval] =
  useState<PendingApproval | null>(null);

const [approvalBusy, setApprovalBusy] = useState(false);
 const transport = useMemo(
  () =>
    new DefaultChatTransport({
      api: "/api/chat",
      body: { threadId: thread.id },
      prepareSendMessagesRequest: ({ messages, body }) => {
        const latestUserMessage = [...messages]
          .reverse()
          .find((message) => message.role === "user");

        const latestText = latestUserMessage?.parts
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join(" ") ?? "";

        const memories = retrieveMemoriesWithinBudget(
         latestText,
            300,
            5,
      ).map(
          (memory) => ({
            content: memory.content,
            category: memory.category,
          }),
        );

        return {
          body: {
            ...body,
            messages,
            memories,
          },
        };
      },
    }),
  [thread.id],
);
  const { messages, sendMessage, status, error, stop, setMessages } = useChat<EscanorMessage>({
    id: thread.id,
    messages: thread.messages,
    transport,
    onFinish: ({ messages: next }) => onPersist(next),
    onError: (cause) => toast.error(cause.message || "The solar engine could not answer."),
  });

  useEffect(() => { setLocalMessages(messages); }, [messages]);
  useEffect(() => { if (status === "ready" || status === "error") inputRef.current?.focus(); }, [status]);
  useEffect(() => {
    if (status !== "ready" || requestStartedAt.current === null) return;
    const finalIndex = messages.length - 1;
    const finalMessage = messages[finalIndex];
    if (!finalMessage || finalMessage.role !== "assistant" || finalMessage.metadata) return;
    const latencyMs = Math.max(1, Math.round(performance.now() - requestStartedAt.current));
    requestStartedAt.current = null;
    const routing = requestRoutingMetadata.current;


const completionMetadata = {
  level: "L5",
 path: requestWasVision.current
  ? "Local Qwen 2.5 VL 3B"
  : requestWasFallback.current
    ? "Local Qwen 2.5 7B (fallback)"
    : "Local Qwen 2.5 7B",
  latencyMs,
  tokensAvoided: 0,
  ...(routing?.task !== undefined
    ? { task: routing.task }
    : {}),
  ...(routing?.complexity !== undefined
    ? { complexity: routing.complexity }
    : {}),
  ...(routing?.estimatedInputTokens !== undefined
    ? { estimatedInputTokens: routing.estimatedInputTokens }
    : {}),
  ...(routing?.routeReason !== undefined
    ? { routeReason: routing.routeReason }
    : {}),
} satisfies RouteMetadata;


const routed = messages.map((message, index) =>
  index === finalIndex
    ? { ...message, metadata: completionMetadata }
    : message,
);

recordPerformance(completionMetadata);


requestRoutingMetadata.current = null;
requestWasFallback.current = false;
requestWasVision.current = false;
    setMessages(routed);
    setLocalMessages(routed);
    onPersist(routed);
  }, [messages, onPersist, setMessages, status]);

  
  

const submit = useCallback(async (text: string, files: FileUIPart[] = []) => {
  const prompt = text.trim();
  const hasImages = files.some((file) => file.mediaType.startsWith("image/"));
console.log("L-Escanor attachment check:", files.map((file) => ({
  type: file.type,
  mediaType: file.mediaType,
  urlPrefix: file.url?.slice(0, 30),
})));
  if (
  (!prompt && !hasImages) ||
  agentBusy ||
  status === "submitted" ||
  status === "streaming"
) {
    return;
  }
// Phase 4.5: Route image messages directly to the local vision model.
if (hasImages) {
  requestWasVision.current = true;
  requestWasFallback.current = false;

  requestStartedAt.current = performance.now();
  requestRoutingMetadata.current = {
    task: "general",
    complexity: "medium",
    estimatedInputTokens: 0,
    routeReason: "Image input routed to local Qwen 2.5 VL 3B.",
  };

  void sendMessage({
    text: prompt || "Please analyze this image.",
    files,
  });

  return;
}
  const decision = chooseRoute(prompt);
  const local = resolveLocally(prompt);

  // Phase 2: Preserve deterministic execution.
  if (local) {
    const localMetadata: RouteMetadata = {
      ...local.metadata,
      task: decision.task,
      complexity: decision.complexity,
      routingConfidence: decision.routingConfidence,
      estimatedInputTokens: decision.estimatedInputTokens,
      routeReason: decision.reason,
    };

    recordPerformance(localMetadata);

    const next: EscanorMessage[] = [
      ...localMessages,
      {
        id: crypto.randomUUID(),
        role: "user",
        parts: [{ type: "text", text: prompt }],
      },
      {
        id: crypto.randomUUID(),
        role: "assistant",
        metadata: localMetadata,
        parts: [{ type: "text", text: local.text }],
      },
    ];

    setMessages(next);
    setLocalMessages(next);
    onPersist(next);

    requestAnimationFrame(() => inputRef.current?.focus());
    return;
  }

  // Phase 3: Try registered agent tools where appropriate.
  const shouldTryAgent =
    decision.task === "arithmetic" ||
    decision.task === "unit-conversion" ||
    /\b(analyze|analyse|count|number of)\b.*\b(words|characters|lines|text)\b/i.test(prompt);

  if (shouldTryAgent) {
    setAgentBusy(true);

    try {
      const response = await fetch("/api/agent", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prompt }),
      });

      if (response.ok) {
        const result = await response.json() as {
  success: boolean;
  task?: string;
  tool: string | null;
  output?: string;
  reason: string;
  latencyMs?: number;
  approvalRequired?: boolean;
  approvalId?: string;
  expiresAt?: number;
};
if (
  result.approvalRequired &&
  result.approvalId &&
  result.tool &&
  result.expiresAt
) {
  setPendingApproval({
    approvalId: result.approvalId,
    tool: result.tool,
    expiresAt: result.expiresAt,
    prompt,
  });

  return;
}

        if (
  result.success &&
  result.tool &&
  typeof result.output === "string"
) {
          const agentMetadata: RouteMetadata = {
            level: "L0",
            path: "Deterministic",
            latencyMs: result.latencyMs ?? 0,
            tokensAvoided: 0,
            task: decision.task,
            complexity: decision.complexity,
            routingConfidence: decision.routingConfidence,
            estimatedInputTokens: decision.estimatedInputTokens,
            routeReason: `Agent tool: ${result.tool}. ${result.reason}`,
          };

          recordPerformance(agentMetadata);

          const next: EscanorMessage[] = [
            ...localMessages,
            {
              id: crypto.randomUUID(),
              role: "user",
              parts: [{ type: "text", text: prompt }],
            },
            {
              id: crypto.randomUUID(),
              role: "assistant",
              metadata: agentMetadata,
              parts: [{ type: "text", text: result.output }],
            },
          ];

          setMessages(next);
          setLocalMessages(next);
          onPersist(next);

          return;
        }

        // A recognized tool that lacks permission must not bypass permissions.
        if (!result.success && result.tool) {
          toast.error(result.reason || "Agent tool permission was not granted.");
          return;
        }
      } else {
        toast.error("Agent service unavailable. Falling back to Qwen.");
      }
    } catch {
      toast.error("Agent connection failed. Falling back to Qwen.");
    } finally {
      setAgentBusy(false);
    }
  }

  // Existing Phase 2 routing and Qwen fallback.
  const routingMetadata = {
    task: decision.task,
    complexity: decision.complexity,
    routingConfidence: decision.routingConfidence,
    estimatedInputTokens: decision.estimatedInputTokens,
    routeReason: decision.reason,
  };

  const target =
    decision.target === "local-deterministic"
      ? "local-llm"
      : decision.target;

  if (target === "local-llm") {
    requestWasFallback.current =
      decision.target === "local-deterministic";

    requestStartedAt.current = performance.now();
    requestRoutingMetadata.current = routingMetadata;

    void sendMessage({ text: prompt });
  }
}, [
  agentBusy,
  localMessages,
  onPersist,
  sendMessage,
  setMessages,
  status,
]);


  

const handleApproval = useCallback(
  async (decision: "approve" | "reject") => {
    if (!pendingApproval || approvalBusy) return;

    setApprovalBusy(true);

    try {
      const response = await fetch("/api/agent-approval", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          approvalId: pendingApproval.approvalId,
          decision,
        }),
      });

      const result = await response.json() as {
        success: boolean;
        output?: string;
        reason: string;
        latencyMs?: number;
      };

      // Handle rejection before checking result.success.
      if (decision === "reject") {
        if (!response.ok) {
          toast.error(result.reason || "Could not reject action.");
        } else {
          toast("Action rejected. No tool was executed.");
        }

        setPendingApproval(null);
        return;
      }

      if (!response.ok || !result.success) {
        toast.error(result.reason || "Approval failed.");
        setPendingApproval(null);
        return;
      }

      if (typeof result.output !== "string") {
        toast.error("No output returned.");
        setPendingApproval(null);
        return;
      }

      const metadata: RouteMetadata = {
        level: "L0",
        path: "Deterministic",
        latencyMs: result.latencyMs ?? 0,
        tokensAvoided: 0,
        routeReason: `Approved: ${pendingApproval.tool}`,
      };

      const next: EscanorMessage[] = [
        ...localMessages,
        {
          id: crypto.randomUUID(),
          role: "user",
          parts: [{ type: "text", text: pendingApproval.prompt }],
        },
        {
          id: crypto.randomUUID(),
          role: "assistant",
          metadata,
          parts: [{ type: "text", text: result.output }],
        },
      ];

      setMessages(next);
      setLocalMessages(next);
      onPersist(next);
      setPendingApproval(null);
      toast.success("Approved tool executed.");
    } catch {
      toast.error("Could not process approval.");
    } finally {
      setApprovalBusy(false);
    }
  },
  [pendingApproval, approvalBusy, localMessages, setMessages, onPersist],
);



  const busy =
  agentBusy ||
  status === "submitted" ||
  status === "streaming";
  return (
    <main className="flex min-h-0 flex-1 flex-col bg-background">
      <header className="flex h-20 shrink-0 items-center justify-between border-b border-border px-4 md:px-7">
        <div className="flex min-w-0 items-center gap-3"><Button aria-label="Open menu" onClick={onOpenMenu} variant="ghost" size="icon" className="lg:hidden"><Menu /></Button><div className="min-w-0"><h1 className="truncate font-display text-lg font-bold md:text-xl">{thread.title}</h1><p className="flex items-center gap-1.5 text-xs text-muted-foreground"><span className="size-1.5 rounded-full bg-success" /> Sovereign intelligence online</p></div></div>
        <div className="hidden items-center gap-2 text-xs font-bold text-muted-foreground sm:flex"><Sun className="size-4 text-solar" /><span>ADAPTIVE ROUTING</span></div>
      </header>

      <div className="relative min-h-0 flex-1">
        <Conversation className="absolute inset-0">
          <ConversationContent className="mx-auto min-h-full max-w-3xl justify-end px-4 py-8 md:px-8">
            {localMessages.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
                <div className="sun-seal mb-6"><img src={emblem} alt="L-Escanor" width={1024} height={1024} className="size-28 object-contain md:size-36" /></div>
                <p className="mb-2 text-[10px] font-extrabold tracking-[0.28em] text-solar-deep">THE LION HAS RISEN</p>
                <h2 className="max-w-xl font-display text-4xl font-black leading-tight md:text-5xl">Place your question<br />beneath the sun.</h2>
                <p className="mt-4 max-w-lg text-sm leading-6 text-muted-foreground">I shall spend no more intelligence than necessary—yet no less than perfection demands.</p>
                <div className="mt-7 flex flex-wrap justify-center gap-2">{examples.map((example) => <Button key={example} variant="outline" size="sm" onClick={() => submit(example)}>{example}</Button>)}
                </div>
              </div>
            ) : localMessages.map((message) => (
              <Message key={message.id} from={message.role}>
                {message.role === "assistant" && <div className="flex items-center gap-2"><img src={emblem} alt="" width={1024} height={1024} className="size-7 object-contain" /><span className="text-[10px] font-extrabold tracking-[0.16em] text-solar-deep">L-ESCANOR</span></div>}
                <MessageContent className={message.role === "user" ? "bg-chat-user text-chat-user-foreground" : undefined}>
                  {message.parts.map((part, index) => part.type === "text" ? <MessageResponse key={`${message.id}-${index}`}>{part.text}</MessageResponse> : null)}
                </MessageContent>
                {message.role === "assistant" && (
  <>
    {message.metadata && <RoutingBadge metadata={message.metadata} />}

    <MessageActions>
      <MessageAction
        tooltip="Play response"
        onClick={() => {
          const text = message.parts
            .filter((part) => part.type === "text")
            .map((part) => part.text)
            .join("\n");

          if (!speakEscanor(text)) {
            toast.error("Speech output is unavailable.");
          }
        }}
      >
        <Mic />
      </MessageAction>

      <MessageAction
        tooltip="Stop speech"
        onClick={stopEscanorSpeech}
      >
        <MicOff />
      </MessageAction>

      <MessageAction
        tooltip="Copy answer"
        onClick={() => {
          const text = message.parts
            .filter((part) => part.type === "text")
            .map((part) => part.text)
            .join("");

          void navigator.clipboard.writeText(text);
          toast.success("Answer copied");
        }}
      >
        <Copy />
      </MessageAction>
    </MessageActions>
  </>
)}
              </Message>
            ))}
{pendingApproval && (
  <div className="mx-auto w-full max-w-xl rounded-xl border border-solar/40 bg-card p-5 shadow-lg">
    <div className="mb-3 flex items-center gap-2">
      <ShieldCheck className="size-5 text-solar" />
      <h3 className="font-display text-lg font-bold">
        Permission Required
      </h3>
    </div>

    <p className="text-sm text-muted-foreground">
      L-Escanor wants permission to execute this tool:
    </p>

    <p className="my-3 rounded-md bg-muted p-3 text-sm font-bold">
      {pendingApproval.tool}
    </p>

    <p className="mb-4 text-xs text-muted-foreground">
      This approval expires after two minutes.
    </p>

    <div className="flex gap-3">
      <Button
        className="flex-1"
        variant="solar"
        disabled={approvalBusy}
        onClick={() => void handleApproval("approve")}
      >
        Approve
      </Button>

      <Button
        className="flex-1"
        variant="outline"
        disabled={approvalBusy}
        onClick={() => void handleApproval("reject")}
      >
        Reject
      </Button>
    </div>
  </div>
)}

            {status === "submitted" && <div className="flex items-center gap-3"><img src={emblem} alt="" width={1024} height={1024} className="size-7 object-contain" /><Shimmer className="text-sm font-semibold">Weighing the minimum sufficient path...</Shimmer></div>}
            {error && <p className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error.message}</p>}
          </ConversationContent>
          <ConversationScrollButton />
        </Conversation>
      </div>

      <div className="shrink-0 px-4 pb-4 md:px-8 md:pb-6">
  <div className="mx-auto max-w-3xl">
    
    <div className="mb-3">
      <div className="flex justify-end">
        <Button type="button" size="sm" variant="outline" aria-label="Prompt Builder"
          onClick={() => setBuilderOpen((open) => !open)}>
          <WandSparkles className="mr-2 size-4" /> Prompt Builder
        </Button>
      </div>
      {builderOpen && (
        <div className="mt-3 space-y-3 rounded-xl border border-solar/30 bg-card p-4">
          <div>
            <h3 className="font-display font-bold">Prompt Builder</h3>
            <p className="text-xs text-muted-foreground">Turn a rough idea into a structured prompt. Runs locally without AI tokens.</p>
          </div>
          <textarea
            value={builderDraft}
            onChange={(event) => setBuilderDraft(event.target.value)}
            placeholder="Describe what you want the AI to do..."
            className="min-h-28 w-full resize-y rounded-md border border-border bg-background p-3 text-sm outline-none focus:ring-2 focus:ring-primary"
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" size="sm"
              onClick={() => { setBuilderOpen(false); setBuilderDraft(""); }}>
              Cancel
            </Button>
            <Button type="button" size="sm" variant="solar"
              disabled={!builderDraft.trim()}
              onClick={() => {
                const idea = builderDraft.trim();
                const structuredPrompt = [
                  "Act as a knowledgeable and capable assistant.",
                  "",
                  "OBJECTIVE:",
                  idea,
                  "",
                  "INSTRUCTIONS:",
                  "- Understand the objective before answering.",
                  "- Break complex work into clear, logical steps.",
                  "- State assumptions when information is missing.",
                  "- Prioritize accuracy, relevance, and clarity.",
                  "",
                  "EXPECTED OUTPUT:",
                  "- Provide a well-structured, actionable response.",
                  "- Include examples where useful.",
                  "- Avoid unnecessary repetition and unsupported claims."
                ].join("\n");
                promptController.textInput.setInput(structuredPrompt);
                setBuilderOpen(false);
                setBuilderDraft("");
                toast.success("Structured prompt added to chat");
              }}>
              <WandSparkles className="mr-2 size-4" /> Build prompt
            </Button>
          </div>
        </div>
      )}
    </div>
    <div className="mb-3 rounded-xl border border-border bg-card p-3">
      <p className="mb-2 text-xs font-bold tracking-wider text-muted-foreground">
        L-ESCANOR VOICE AUDITION · GOOGLE UK ENGLISH MALE
      </p>

      <div className="flex flex-wrap gap-2">
        {VOICE_STYLES.map((style) => (
          <Button
            key={style.name}
            type="button"
            size="sm"
            variant="outline"
          onClick={() => speakVoiceStyle(style)}
          >
            {style.name} · Play
          </Button>
        ))}
      </div>
    </div>
    <PromptInput
  accept="image/*"
  multiple
  maxFiles={3}
  maxFileSize={8 * 1024 * 1024}
  onSubmit={({ text, files }) => submit(text, files)}
  className="composer-shadow bg-card"
>      
<PromptInputImagePreviews />

<PromptInputTextarea
        ref={inputRef}
        autoFocus
        placeholder="Address L-Escanor..."
        className="min-h-20 text-[15px]"
      />

      <PromptInputFooter>
        <div className="flex items-center gap-2">
          <span className="px-1 text-[10px] font-bold tracking-[0.12em] text-muted-foreground">
            ENTER TO SEND · SHIFT+ENTER FOR LINE
          </span>
          {isListening && (
            <span className="text-[10px] font-bold text-primary">
              LISTENING...
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <PromptInputButton
            onClick={toggleVoiceInput}
            aria-label={isListening ? "Stop voice input" : "Start voice input"}
          >
            {isListening ? <MicOff /> : <Mic />}
          </PromptInputButton>

          <PromptInputSubmit
            status={status}
            onStop={stop}
            disabled={!busy && false}
            className="bg-primary text-primary-foreground hover:bg-primary/90"
          />
        </div>
      <PromptInputActionMenu>
  <PromptInputActionMenuTrigger aria-label="Add image" />
  <PromptInputActionMenuContent>
    <PromptInputActionAddAttachments label="Add image" />
  </PromptInputActionMenuContent>
</PromptInputActionMenu></PromptInputFooter>
    </PromptInput>

    <p className="mt-2 text-center text-[10px] text-muted-foreground">
      Correctness before pride. Verify critical decisions.
    </p>
  </div>
</div>
    </main>
    );
}

function ChatPanel({ thread, onPersist, onOpenMenu }: {
  thread: EscanorThread;
  onPersist: (messages: EscanorMessage[]) => void;
  onOpenMenu: () => void;
}) {
  return (
    <PromptInputProvider key={thread.id}>
      <ChatPanelContent
        thread={thread}
        onPersist={onPersist}
        onOpenMenu={onOpenMenu}
      />
    </PromptInputProvider>
  );
}

export function LEscanorChat({ threadId }: { threadId: string }) {
  const navigate = useNavigate();
  const [threads, setThreads] = useState<EscanorThread[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => { const saved = readThreads(); const exists = saved.some((thread) => thread.id === threadId); const next = exists ? saved : [{ id: threadId, title: "Untitled decree", updatedAt: Date.now(), messages: [] }, ...saved]; if (!exists) writeThreads(next); setThreads(next); setHydrated(true); }, [threadId]);
  const current = threads.find((thread) => thread.id === threadId) ?? { id: threadId, title: "Untitled decree", updatedAt: Date.now(), messages: [] };
  const create = () => { const thread = createThread(); const next = [thread, ...readThreads()]; writeThreads(next); setThreads(next); void navigate({ to: "/chat/$threadId", params: { threadId: thread.id } }); setMenuOpen(false); };
  const remove = (id: string) => { const remaining = readThreads().filter((thread) => thread.id !== id); writeThreads(remaining); if (id !== threadId) { setThreads(remaining); return; } const next = remaining[0] ?? createThread(); if (remaining.length === 0) writeThreads([next]); void navigate({ to: "/chat/$threadId", params: { threadId: next.id } }); };
  const persist = useCallback((messages: EscanorMessage[]) => setThreads(updateThreadMessages(threadId, messages)), [threadId]);
  if (!hydrated) return <div className="flex h-dvh items-center justify-center bg-background"><p className="font-display text-lg font-bold text-primary">Raising the sun...</p></div>;
  return <div className="flex h-dvh overflow-hidden"><div className="hidden w-72 shrink-0 lg:block"><ThreadList activeId={threadId} threads={threads} onNew={create} onDelete={remove} /></div>{menuOpen && <div className="fixed inset-0 z-50 flex lg:hidden"><button aria-label="Close menu" className="absolute inset-0 bg-overlay" onClick={() => setMenuOpen(false)} /><div className="relative w-[min(85vw,20rem)]"><Button aria-label="Close menu" variant="ghost" size="icon" className="absolute right-2 top-3 z-10" onClick={() => setMenuOpen(false)}><X /></Button><ThreadList activeId={threadId} threads={threads} onNew={create} onDelete={remove} /></div></div>}<ChatPanel key={threadId} thread={current} onPersist={persist} onOpenMenu={() => setMenuOpen(true)} /></div>;
}