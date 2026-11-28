import { useChat } from "@ai-sdk/react";
import { Link, useNavigate } from "@tanstack/react-router";
import { DefaultChatTransport, type FileUIPart } from "ai";
import { Copy, Lock, Menu, Mic, MicOff, ShieldCheck, Sun, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { EscanorSidebar } from "@/components/escanor-sidebar";
import type { ModelsApiResponse } from "@/components/model-hub-panel";
import {
  PromptIntelligencePanel,
  type PromptActiveTool,
} from "@/components/prompt-intelligence-panel";
import { SolarEclipseLogo } from "@/components/solar-eclipse-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
  MessageResponse,
} from "@/components/ai-elements/message";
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
import { resolveLocally } from "@/lib/l-escanor-router";
import { speakEscanor, stopEscanorSpeech } from "@/lib/l-escanor-voice";
import { getHistoricalModelStats, recordPerformance } from "../lib/l-escanor-performance";
import { getBenchmarkRoutingStats } from "@/lib/l-escanor-benchmark";
import { recordOptimizationComparison } from "@/lib/l-escanor-analytics";
import { chooseRoute } from "@/lib/l-escanor-policy";
import { optimizePrompt, type PromptOptimizationMode } from "@/lib/l-escanor-prompt-optimizer";
import { optimizeConversationContext } from "@/lib/l-escanor-context";
import {
  DEFAULT_CLIENT_POLICY,
  readRoutingPolicyConfig,
  writeRoutingPolicyConfig,
} from "@/lib/l-escanor-policy-storage";
import type { ModelDescriptor, RoutingPolicyConfig } from "@/lib/l-escanor-model-types";
import { analyzePromptCostAndSuggestions, formatUsd } from "@/lib/l-escanor-cost";
import { retrieveMemoriesWithinBudget } from "@/lib/l-escanor-memory";
import {
  createThread,
  readThreads,
  renameThread,
  updateThreadMessages,
  writeThreads,
} from "@/lib/l-escanor-storage";
import type { EscanorMessage, EscanorThread, RouteMetadata } from "@/lib/l-escanor-types";

const examples = [
  "Explain quantum computing simply",
  "Convert 12 km to meters",
  "Design a 7-day study plan",
];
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
type PendingApproval = {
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
      <span className="route-chip">
        {metadata.level} · {metadata.path}
      </span>
      {metadata.provider && metadata.provider !== "deterministic" && (
        <span className="route-chip">PROVIDER: {metadata.provider}</span>
      )}
      {metadata.pricingTier && <span className="route-chip">TIER: {metadata.pricingTier}</span>}
      <span className="route-chip">{metadata.latencyMs}MS</span>

      {metadata.task && <span className="route-chip">TASK: {metadata.task}</span>}

      {metadata.complexity && <span className="route-chip">COMPLEXITY: {metadata.complexity}</span>}

      {metadata.estimatedInputTokens !== undefined && (
        <span className="route-chip">~{metadata.estimatedInputTokens} EST. INPUT TOKENS</span>
      )}

      {metadata.measuredTotalTokens !== undefined && (
        <span className="route-chip">{metadata.measuredTotalTokens} ACTUAL TOKENS</span>
      )}

      {metadata.measuredInputTokens !== undefined &&
        metadata.measuredOutputTokens !== undefined && (
          <span className="route-chip">
            {metadata.measuredInputTokens} IN / {metadata.measuredOutputTokens} OUT (ACTUAL)
          </span>
        )}

      {metadata.cachedInputTokens !== undefined && metadata.cachedInputTokens > 0 && (
        <span className="route-chip">{metadata.cachedInputTokens} CACHED IN</span>
      )}

      {metadata.reasoningTokens !== undefined && metadata.reasoningTokens > 0 && (
        <span className="route-chip">{metadata.reasoningTokens} REASONING</span>
      )}

      {metadata.costStatus && (
        <span className="route-chip">
          {metadata.costStatus === "free-local"
            ? "$0.00 API (LOCAL)"
            : metadata.costStatus === "free-within-quota"
              ? "$0.00 API (FREE QUOTA)"
              : metadata.costStatus === "unknown"
                ? "COST: UNKNOWN"
                : typeof metadata.estimatedCostUsd === "number"
                  ? `COST: ${formatUsd(metadata.estimatedCostUsd)} (${metadata.costStatus.toUpperCase()})`
                  : "COST: UNKNOWN"}
        </span>
      )}

      {metadata.contextOptimization?.status === "optimized" && (
        <span className="route-chip">
          CTX OPTIMIZED (-~{metadata.contextOptimization.tokensSavedEstimate} EST. TOK)
        </span>
      )}

      {metadata.fallbackAttempts && metadata.fallbackAttempts.length > 0 && (
        <span className="route-chip">
          FALLBACK AFTER {metadata.fallbackAttempts.length} ATTEMPT
          {metadata.fallbackAttempts.length === 1 ? "" : "S"}
        </span>
      )}

      {metadata.routeReason && <span className="route-chip">{metadata.routeReason}</span>}

      {metadata.cloudDataNotice && <span className="route-chip">{metadata.cloudDataNotice}</span>}

      {metadata.tokensAvoided > 0 && (
        <span className="route-chip">~{metadata.tokensAvoided} EST. TOKENS AVOIDED</span>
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
  const [activePromptTool, setActivePromptTool] = useState<PromptActiveTool>("none");
  const [inputRateInput, setInputRateInput] = useState("0");
  const [outputRateInput, setOutputRateInput] = useState("0");
  const [optimizerMode, setOptimizerMode] = useState<PromptOptimizationMode>("balanced");
  const [builderDraft, setBuilderDraft] = useState("");
  const [recheckerDraft, setRecheckerDraft] = useState("");
  const [policy, setPolicy] = useState<RoutingPolicyConfig>(() => readRoutingPolicyConfig());
  const [availableModels, setAvailableModels] = useState<ModelDescriptor[]>([]);
  const policyRef = useRef(policy);
  policyRef.current = policy;

  const updatePolicy = useCallback((patch: Partial<RoutingPolicyConfig>) => {
    setPolicy((prev) => {
      const next = { ...prev, ...patch };
      writeRoutingPolicyConfig(next);
      return next;
    });
  }, []);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      localOnly: String(policy.localOnly),
      allowPaidModels: String(policy.allowPaidModels),
    });

    fetch(`/api/models?${params.toString()}`)
      .then((res) => (res.ok ? (res.json() as Promise<ModelsApiResponse>) : null))
      .then((payload) => {
        if (!active || !payload?.success || !Array.isArray(payload.models)) return;
        setAvailableModels(payload.models);
      })
      .catch(() => {
        // Silent in offline/test contexts; server orchestration still handles routing.
      });

    return () => {
      active = false;
    };
  }, [policy.allowPaidModels, policy.localOnly]);

  const selectableModels = useMemo(
    () =>
      availableModels.filter(
        (m) =>
          m.available &&
          (!policy.localOnly || m.locality === "local") &&
          (policy.allowPaidModels || m.tier !== "paid"),
      ),
    [availableModels, policy.allowPaidModels, policy.localOnly],
  );

  const applyPromptToChat = useCallback(
    (prompt: string, successMessage: string) => {
      promptController.textInput.setInput(prompt);
      toast.success(successMessage);
    },
    [promptController],
  );

  const toggleVoiceInput = useCallback(() => {
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      return;
    }

    const speechWindow = window as SpeechRecognitionWindow;
    const SpeechRecognition =
      speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;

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
        baseText ? `${baseText} ${transcript}`.trim() : transcript.trim(),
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
  const [pendingApproval, setPendingApproval] = useState<PendingApproval | null>(null);

  const [approvalBusy, setApprovalBusy] = useState(false);

  const hasAttachedImages = promptController.attachments.files.some((file) =>
    file.mediaType.startsWith("image/"),
  );

  const costAnalysis = useMemo(() => {
    if (activePromptTool !== "cost") return null;

    return analyzePromptCostAndSuggestions({
      prompt: promptController.textInput.value,
      hasImages: hasAttachedImages,
      historyMessages: localMessages,
      inputRatePerMillion: Number.parseFloat(inputRateInput) || 0,
      outputRatePerMillion: Number.parseFloat(outputRateInput) || 0,
    });
  }, [
    activePromptTool,
    hasAttachedImages,
    inputRateInput,
    localMessages,
    outputRateInput,
    promptController.textInput.value,
  ]);

  const promptOptimization = useMemo(() => {
    if (activePromptTool !== "cost") return null;
    return optimizePrompt(promptController.textInput.value, optimizerMode);
  }, [activePromptTool, optimizerMode, promptController.textInput.value]);

  const contextFitPreview = useMemo(() => {
    if (activePromptTool !== "cost") return null;
    const selectedModel = availableModels.find((m) => m.id === policy.preferredModelId);
    const windowSize = selectedModel?.contextWindow ?? 8192;
    const previewMessages = promptController.textInput.value.trim()
      ? [
          ...localMessages,
          {
            id: "preview-user",
            role: "user" as const,
            parts: [{ type: "text" as const, text: promptController.textInput.value }],
          },
        ]
      : localMessages;

    return optimizeConversationContext({
      messages: previewMessages,
      systemPrompt: "",
      budget: { modelContextWindow: windowSize },
    });
  }, [
    activePromptTool,
    availableModels,
    localMessages,
    policy.preferredModelId,
    promptController.textInput.value,
  ]);
  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        body: { threadId: thread.id },
        prepareSendMessagesRequest: ({ messages, body }) => {
          const latestUserMessage = [...messages]
            .reverse()
            .find((message) => message.role === "user");

          const latestText =
            latestUserMessage?.parts
              .filter((part) => part.type === "text")
              .map((part) => part.text)
              .join(" ") ?? "";

          const memories = retrieveMemoriesWithinBudget(latestText, 300, 5).map((memory) => ({
            content: memory.content,
            category: memory.category,
          }));

          const perfStats = getHistoricalModelStats();
          const benchStats = getBenchmarkRoutingStats();
          const mergedStats = perfStats.map((stat) => {
            const bench = benchStats.find((b) => b.modelId === stat.modelId);
            return bench
              ? {
                  ...stat,
                  avgCorrectnessScore: bench.avgCorrectnessScore,
                  avgTokensPerSec: bench.avgTokensPerSec,
                }
              : stat;
          });
          for (const bench of benchStats) {
            if (!mergedStats.some((m) => m.modelId === bench.modelId)) {
              mergedStats.push({
                modelId: bench.modelId,
                avgLatencyMs: bench.avgLatencyMs,
                sampleCount: bench.sampleCount,
                avgCorrectnessScore: bench.avgCorrectnessScore,
                avgTokensPerSec: bench.avgTokensPerSec,
              });
            }
          }

          return {
            body: {
              ...body,
              messages,
              memories,
              policy: policyRef.current,
              historicalStats: mergedStats,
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

  useEffect(() => {
    setLocalMessages(messages);
  }, [messages]);
  useEffect(() => {
    if (status === "ready" || status === "error") inputRef.current?.focus();
  }, [status]);
  useEffect(() => {
    if (status !== "ready" || requestStartedAt.current === null) return;
    const finalIndex = messages.length - 1;
    const finalMessage = messages[finalIndex];
    if (!finalMessage || finalMessage.role !== "assistant") return;
    const latencyMs = Math.max(1, Math.round(performance.now() - requestStartedAt.current));
    requestStartedAt.current = null;
    const routing = requestRoutingMetadata.current;
    const measuredUsage = finalMessage.metadata;
    const completionMetadata = {
      ...measuredUsage,
      level: measuredUsage?.level ?? "L1",
      path:
        measuredUsage?.path ??
        (requestWasVision.current
          ? "Vision Orchestration"
          : requestWasFallback.current
            ? "Orchestrated Model (fallback)"
            : "Orchestrated Model"),
      latencyMs: measuredUsage?.latencyMs ?? latencyMs,
      tokensAvoided: measuredUsage?.tokensAvoided ?? 0,
      tokenUsageSource: measuredUsage?.tokenUsageSource ?? "estimated",
      ...(measuredUsage?.task !== undefined
        ? { task: measuredUsage.task }
        : routing?.task !== undefined
          ? { task: routing.task }
          : {}),
      ...(measuredUsage?.complexity !== undefined
        ? { complexity: measuredUsage.complexity }
        : routing?.complexity !== undefined
          ? { complexity: routing.complexity }
          : {}),
      ...(measuredUsage?.estimatedInputTokens !== undefined
        ? { estimatedInputTokens: measuredUsage.estimatedInputTokens }
        : routing?.estimatedInputTokens !== undefined
          ? { estimatedInputTokens: routing.estimatedInputTokens }
          : {}),
      ...(measuredUsage?.routeReason !== undefined
        ? { routeReason: measuredUsage.routeReason }
        : routing?.routeReason !== undefined
          ? { routeReason: routing.routeReason }
          : {}),
    } satisfies RouteMetadata;

    const routed = messages.map((message, index) =>
      index === finalIndex ? { ...message, metadata: completionMetadata } : message,
    );

    recordPerformance(completionMetadata);

    requestRoutingMetadata.current = null;
    requestWasFallback.current = false;
    requestWasVision.current = false;
    setMessages(routed);
    setLocalMessages(routed);
    onPersist(routed);
  }, [messages, onPersist, setMessages, status]);

  const submit = useCallback(
    async (text: string, files: FileUIPart[] = []) => {
      const prompt = text.trim();
      const hasImages = files.some((file) => file.mediaType.startsWith("image/"));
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
          task: "image-understanding",
          complexity: "medium",
          estimatedInputTokens: 0,
          routeReason: "Image input routed to vision-capable orchestration.",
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
            const result = (await response.json()) as {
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
            if (result.approvalRequired && result.approvalId && result.tool && result.expiresAt) {
              setPendingApproval({
                approvalId: result.approvalId,
                tool: result.tool,
                expiresAt: result.expiresAt,
                prompt,
              });

              return;
            }

            if (result.success && result.tool && typeof result.output === "string") {
              const agentMetadata: RouteMetadata = {
                level: "L0",
                path: "Deterministic",
                latencyMs: result.latencyMs ?? 0,
                tokensAvoided: 0,
                tokenUsageSource: "estimated",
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

            // Tool parsing/execution failures are not an answer. Preserve the failed
            // attempt in the UI, then let the configured local model handle it.
            if (!result.success && result.tool) {
              toast.warning(
                result.reason || "Agent tool could not complete this request. Routing to AI model.",
              );
            }
          } else {
            toast.error("Agent service unavailable. Falling back to AI orchestration.");
          }
        } catch {
          toast.error("Agent connection failed. Falling back to AI orchestration.");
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

      const target = decision.target === "local-deterministic" ? "local-llm" : decision.target;

      if (target === "local-llm") {
        requestWasFallback.current = decision.target === "local-deterministic";

        requestStartedAt.current = performance.now();
        requestRoutingMetadata.current = routingMetadata;

        void sendMessage({ text: prompt });
      }
    },
    [agentBusy, localMessages, onPersist, sendMessage, setMessages, status],
  );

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

        const result = (await response.json()) as {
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
          tokenUsageSource: "estimated",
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
        recordPerformance(metadata);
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

  const busy = agentBusy || status === "submitted" || status === "streaming";
  return (
    <main className="solar-surface flex min-h-0 min-w-0 w-full flex-1 flex-col overflow-x-hidden">
      <header className="flex h-20 shrink-0 items-center justify-between gap-2 border-b border-border bg-card/70 px-3 backdrop-blur-sm sm:px-4 md:px-7">
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
          <Button
            aria-label="Open menu"
            onClick={onOpenMenu}
            variant="ghost"
            size="icon"
            className="shrink-0 lg:hidden"
          >
            <Menu />
          </Button>
          <SolarEclipseLogo variant="icon" size="sm" decorative className="shrink-0 lg:hidden" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-display text-base font-bold sm:text-lg md:text-xl">
              {thread.title}
            </h1>
            <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
              <span className="size-1.5 shrink-0 rounded-full bg-success" />
              <span className="truncate">Solar Sovereign orchestration ready</span>
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div className="hidden items-center gap-1.5 sm:flex">
            <label htmlFor="chat-model-selector" className="sr-only">
              Select AI model
            </label>
            <select
              id="chat-model-selector"
              aria-label="Select AI model"
              value={policy.preferredModelId ?? DEFAULT_CLIENT_POLICY.preferredModelId}
              onChange={(e) => updatePolicy({ preferredModelId: e.target.value })}
              className="h-8 max-w-48 rounded-full border border-solar/30 bg-card px-3 text-[11px] font-semibold text-foreground outline-none focus:ring-1 focus:ring-ring"
            >
              <option value="auto">
                {policy.localOnly ? "Auto (Local-Only)" : "Auto (Local-First · Free)"}
              </option>
              {selectableModels.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.displayName}
                </option>
              ))}
            </select>
          </div>
          <Link
            to="/models"
            title="Open Model Hub"
            className="hidden items-center gap-1.5 rounded-full border border-solar/30 bg-card px-3 py-1 text-[11px] font-bold tracking-[0.12em] text-muted-foreground transition-colors hover:border-solar hover:text-foreground md:flex"
          >
            {policy.localOnly ? (
              <>
                <Lock className="size-3.5 text-success" />
                <span>LOCAL-ONLY</span>
              </>
            ) : (
              <>
                <Sun className="size-3.5 text-solar-deep dark:text-solar" />
                <span>MODEL HUB</span>
              </>
            )}
          </Link>
          <ThemeToggle compact />
        </div>
      </header>

      <div className="relative min-h-0 flex-1">
        <Conversation className="absolute inset-0">
          <ConversationContent className="mx-auto min-h-full max-w-3xl justify-end px-4 py-8 md:px-8">
            {localMessages.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
                <div className="sun-seal mb-6">
                  <SolarEclipseLogo variant="symbol" size="xl" animated />
                </div>
                <p className="mb-2 text-[10px] font-extrabold tracking-[0.28em] text-solar-deep dark:text-solar">
                  SOLAR SOVEREIGN
                </p>
                <h2 className="max-w-xl font-display text-4xl font-black leading-tight md:text-5xl">
                  Place your question
                  <br />
                  beneath the eclipse.
                </h2>
                <p className="mt-4 max-w-lg text-sm leading-6 text-muted-foreground">
                  Minimum necessary intelligence—precision routing across local solvers, models, and
                  tools without wasted tokens.
                </p>
                <div className="mt-7 flex flex-wrap justify-center gap-2">
                  {examples.map((example) => (
                    <Button
                      key={example}
                      variant="outline"
                      size="sm"
                      className="border-solar/30 hover:border-solar hover:bg-accent"
                      onClick={() => submit(example)}
                    >
                      {example}
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              localMessages.map((message) => (
                <Message key={message.id} from={message.role}>
                  {message.role === "assistant" && (
                    <div className="flex items-center gap-2">
                      <SolarEclipseLogo variant="icon" size="xs" decorative />
                      <span className="text-[10px] font-extrabold tracking-[0.18em] text-solar-deep dark:text-solar">
                        L-ESCANOR
                      </span>
                    </div>
                  )}
                  <MessageContent
                    className={
                      message.role === "user" ? "bg-chat-user text-chat-user-foreground" : undefined
                    }
                  >
                    {message.parts.map((part, index) => {
                      if (part.type === "text") {
                        return (
                          <MessageResponse key={`${message.id}-${index}`}>
                            {part.text}
                          </MessageResponse>
                        );
                      }

                      if (part.type === "file" && part.mediaType.startsWith("image/")) {
                        return (
                          <img
                            key={`${message.id}-${index}`}
                            src={part.url}
                            alt="User-supplied attachment"
                            className="mt-2 max-h-80 max-w-full rounded-lg border border-border object-contain"
                          />
                        );
                      }

                      return null;
                    })}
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

                        <MessageAction tooltip="Stop speech" onClick={stopEscanorSpeech}>
                          <MicOff />
                        </MessageAction>

                        <MessageAction
                          tooltip="Copy answer"
                          onClick={() => {
                            const text = message.parts
                              .filter((part) => part.type === "text")
                              .map((part) => part.text)
                              .join("");

                            void navigator.clipboard
                              .writeText(text)
                              .then(() => toast.success("Answer copied"))
                              .catch(() =>
                                toast.error("Copying is unavailable in this browser context."),
                              );
                          }}
                        >
                          <Copy />
                        </MessageAction>
                      </MessageActions>
                    </>
                  )}
                </Message>
              ))
            )}
            {pendingApproval && (
              <div className="mx-auto w-full max-w-xl rounded-xl border border-solar/40 bg-card p-5 shadow-lg">
                <div className="mb-3 flex items-center gap-2">
                  <ShieldCheck className="size-5 text-solar" />
                  <h3 className="font-display text-lg font-bold">Permission Required</h3>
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

            {status === "submitted" && (
              <div className="flex items-center gap-3">
                <SolarEclipseLogo variant="icon" size="xs" decorative />
                <Shimmer className="text-sm font-semibold">
                  Weighing the minimum sufficient path...
                </Shimmer>
              </div>
            )}
            {error && (
              <p className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                {error.message}
              </p>
            )}
          </ConversationContent>
          {localMessages.length > 0 && <ConversationScrollButton />}
        </Conversation>
      </div>

      <div className="shrink-0 px-4 pb-4 md:px-8 md:pb-6">
        <div className="mx-auto max-w-3xl">
          <PromptIntelligencePanel
            activeTool={activePromptTool}
            onActiveToolChange={setActivePromptTool}
            chatInputValue={promptController.textInput.value}
            onApplyToChat={applyPromptToChat}
            builderDraft={builderDraft}
            onBuilderDraftChange={setBuilderDraft}
            recheckerDraft={recheckerDraft}
            onRecheckerDraftChange={setRecheckerDraft}
            policy={policy}
            onPolicyPatch={updatePolicy}
          />
          {activePromptTool === "cost" && costAnalysis && (
            <div
              aria-label="API Cost Suggestion"
              className="solar-card mb-3 space-y-3 rounded-xl border-solar/30 p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-display font-bold">API Cost Suggestion</h3>
                  <p className="text-xs text-muted-foreground">
                    Inspect route selection, estimated tokens, and user-supplied cloud API cost
                    comparison.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setActivePromptTool("none")}
                >
                  Close
                </Button>
              </div>

              <div className="grid gap-2 rounded-lg border border-border bg-muted/40 p-3 text-xs sm:grid-cols-3">
                <div>
                  <p className="font-semibold text-muted-foreground">Configured route</p>
                  <p className="mt-0.5 font-bold text-foreground">{costAnalysis.configuredModel}</p>
                  <p className="text-[11px] text-muted-foreground">
                    Task: {costAnalysis.task} · Complexity: {costAnalysis.complexity}
                  </p>
                </div>
                <div>
                  <p className="font-semibold text-muted-foreground">Estimated tokens</p>
                  <p className="mt-0.5 font-bold text-foreground">
                    ~{costAnalysis.totalEstimatedInputTokens} in /{" "}
                    {costAnalysis.estimatedOutputTokens.min ===
                    costAnalysis.estimatedOutputTokens.max
                      ? `${costAnalysis.estimatedOutputTokens.min}`
                      : `${costAnalysis.estimatedOutputTokens.min}–${costAnalysis.estimatedOutputTokens.max}`}{" "}
                    out
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Prompt ~{costAnalysis.promptInputTokens} + history ~
                    {costAnalysis.historyInputTokens} (heuristic)
                  </p>
                </div>
                <div>
                  <p className="font-semibold text-muted-foreground">Scenario API cost</p>
                  <p className="mt-0.5 font-bold text-foreground">
                    {costAnalysis.estimatedCostMin.totalCostUsd ===
                    costAnalysis.estimatedCostMax.totalCostUsd
                      ? formatUsd(costAnalysis.estimatedCostMin.totalCostUsd)
                      : `${formatUsd(costAnalysis.estimatedCostMin.totalCostUsd)} – ${formatUsd(costAnalysis.estimatedCostMax.totalCostUsd)}`}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Local Ollama: $0.00/token (uses local compute)
                  </p>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="cost-input-rate" className="block text-xs font-semibold">
                    Input rate ($ / 1M tokens)
                  </label>
                  <input
                    id="cost-input-rate"
                    type="number"
                    min="0"
                    step="0.01"
                    value={inputRateInput}
                    onChange={(event) => setInputRateInput(event.target.value)}
                    className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
                <div>
                  <label htmlFor="cost-output-rate" className="block text-xs font-semibold">
                    Output rate ($ / 1M tokens)
                  </label>
                  <input
                    id="cost-output-rate"
                    type="number"
                    min="0"
                    step="0.01"
                    value={outputRateInput}
                    onChange={(event) => setOutputRateInput(event.target.value)}
                    className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-foreground">Optimization suggestions</p>
                <ul className="space-y-2">
                  {costAnalysis.suggestions.map((suggestion) => (
                    <li
                      key={suggestion.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background p-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-foreground">{suggestion.title}</p>
                        <p className="mt-0.5 text-muted-foreground">{suggestion.detail}</p>
                      </div>
                      {suggestion.action === "trim-filler" && costAnalysis.trimmedPrompt && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            if (!costAnalysis.trimmedPrompt) return;
                            promptController.textInput.setInput(costAnalysis.trimmedPrompt);
                            toast.success("Trimmed filler from prompt.");
                          }}
                        >
                          Trim filler
                        </Button>
                      )}
                      {suggestion.action === "rebuild" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setBuilderDraft(promptController.textInput.value);
                            setActivePromptTool("builder");
                          }}
                        >
                          Open in Prompt Builder
                        </Button>
                      )}
                      {suggestion.action === "recheck" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setRecheckerDraft(promptController.textInput.value);
                            setActivePromptTool("rechecker");
                          }}
                        >
                          Check in Prompt Rechecker
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              {promptOptimization && (
                <div className="space-y-2.5 rounded-lg border border-border bg-muted/30 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-foreground">
                        Prompt Optimizer ({optimizerMode} mode)
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Heuristic comparison (~chars/4). Explicit approval is required before
                        applying.
                      </p>
                    </div>
                    <div className="flex gap-1">
                      {(["conservative", "balanced", "efficient"] as const).map((mode) => (
                        <Button
                          key={mode}
                          type="button"
                          size="sm"
                          variant={optimizerMode === mode ? "solar" : "outline"}
                          onClick={() => setOptimizerMode(mode)}
                          className="h-7 px-2.5 text-[11px] capitalize"
                        >
                          {mode}
                        </Button>
                      ))}
                    </div>
                  </div>

                  {promptOptimization.originalLength === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      Type a prompt in chat to inspect before-and-after optimization savings.
                    </p>
                  ) : (
                    <>
                      <div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground">
                        <span>
                          Original: {promptOptimization.originalLength} chars (~
                          {promptOptimization.originalTokens} est. tok)
                        </span>
                        <span>
                          Optimized: {promptOptimization.optimizedLength} chars (~
                          {promptOptimization.optimizedTokens} est. tok)
                        </span>
                        <span className="font-semibold text-foreground">
                          Reduction:{" "}
                          {promptOptimization.reductionPercent !== null
                            ? `${promptOptimization.reductionPercent}%`
                            : "0%"}
                        </span>
                      </div>

                      {promptOptimization.changed ? (
                        <div className="grid gap-2 sm:grid-cols-2">
                          <div className="rounded-md border border-border bg-background p-2 text-xs">
                            <p className="mb-1 text-[10px] font-bold uppercase text-muted-foreground">
                              Original
                            </p>
                            <pre className="max-h-24 overflow-y-auto whitespace-pre-wrap font-sans">
                              {promptOptimization.originalPrompt}
                            </pre>
                          </div>
                          <div className="rounded-md border border-solar/40 bg-background p-2 text-xs">
                            <p className="mb-1 text-[10px] font-bold uppercase text-solar-deep dark:text-solar">
                              Optimized preview
                            </p>
                            <pre className="max-h-24 overflow-y-auto whitespace-pre-wrap font-sans">
                              {promptOptimization.optimizedPrompt}
                            </pre>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          No safe redundant text detected in {optimizerMode} mode; technical phrases
                          preserved intact.
                        </p>
                      )}

                      {promptOptimization.diagnostics.unclearInstructions.length > 0 && (
                        <p className="text-[11px] text-warning">
                          {promptOptimization.diagnostics.unclearInstructions[0]}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] text-muted-foreground">
                          {contextFitPreview
                            ? `Context window fit (~${contextFitPreview.report.originalEstimatedTokens} / ${contextFitPreview.report.budgetTokens} input budget): ${contextFitPreview.report.status}`
                            : ""}
                        </span>
                        {promptOptimization.changed && (
                          <Button
                            type="button"
                            size="sm"
                            variant="solar"
                            onClick={() => {
                              promptController.textInput.setInput(
                                promptOptimization.optimizedPrompt,
                              );
                              recordOptimizationComparison(promptOptimization);
                              toast.success("Optimized prompt applied to composer.");
                            }}
                          >
                            Apply optimized prompt
                          </Button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
          <div className="solar-card mb-3 rounded-xl p-3">
            <p className="mb-2 text-xs font-bold tracking-wider text-muted-foreground">
              L-ESCANOR VOICE AUDITION · BROWSER SPEECH SYNTHESIS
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
                  <span className="text-[10px] font-bold text-primary">LISTENING...</span>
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
                  disabled={
                    agentBusy ||
                    (!busy && !promptController.textInput.value.trim() && !hasAttachedImages)
                  }
                  className="bg-solar text-solar-foreground hover:bg-solar/90"
                />
              </div>
              <PromptInputActionMenu>
                <PromptInputActionMenuTrigger aria-label="Add image" />
                <PromptInputActionMenuContent>
                  <PromptInputActionAddAttachments label="Add image" />
                </PromptInputActionMenuContent>
              </PromptInputActionMenu>
            </PromptInputFooter>
          </PromptInput>

          <p className="mt-2 text-center text-[10px] text-muted-foreground">
            Correctness before pride. Verify critical decisions.
          </p>
        </div>
      </div>
    </main>
  );
}

function ChatPanel({
  thread,
  onPersist,
  onOpenMenu,
}: {
  thread: EscanorThread;
  onPersist: (messages: EscanorMessage[]) => void;
  onOpenMenu: () => void;
}) {
  return (
    <PromptInputProvider key={thread.id}>
      <ChatPanelContent thread={thread} onPersist={onPersist} onOpenMenu={onOpenMenu} />
    </PromptInputProvider>
  );
}

export function LEscanorChat({ threadId }: { threadId: string }) {
  const navigate = useNavigate();
  const [threads, setThreads] = useState<EscanorThread[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    const saved = readThreads();
    const exists = saved.some((thread) => thread.id === threadId);
    const next = exists
      ? saved
      : [{ id: threadId, title: "Untitled decree", updatedAt: Date.now(), messages: [] }, ...saved];
    if (!exists) writeThreads(next);
    setThreads(next);
    setHydrated(true);
  }, [threadId]);
  const current = threads.find((thread) => thread.id === threadId) ?? {
    id: threadId,
    title: "Untitled decree",
    updatedAt: Date.now(),
    messages: [],
  };
  const create = () => {
    const thread = createThread();
    const next = [thread, ...readThreads()];
    writeThreads(next);
    setThreads(next);
    void navigate({ to: "/chat/$threadId", params: { threadId: thread.id } });
    setMenuOpen(false);
  };
  const remove = (id: string) => {
    const remaining = readThreads().filter((thread) => thread.id !== id);
    writeThreads(remaining);
    if (id !== threadId) {
      setThreads(remaining);
      return;
    }
    const next = remaining[0] ?? createThread();
    if (remaining.length === 0) writeThreads([next]);
    void navigate({ to: "/chat/$threadId", params: { threadId: next.id } });
  };
  const rename = (id: string, title: string) => {
    setThreads(renameThread(id, title));
  };
  const persist = useCallback(
    (messages: EscanorMessage[]) => setThreads(updateThreadMessages(threadId, messages)),
    [threadId],
  );
  if (!hydrated)
    return (
      <div className="solar-surface flex h-dvh flex-col items-center justify-center gap-3">
        <SolarEclipseLogo variant="symbol" size="lg" />
        <p className="font-display text-lg font-bold tracking-[0.14em] text-solar-deep dark:text-solar">
          SOLAR SOVEREIGN
        </p>
      </div>
    );
  return (
    <div className="flex h-dvh overflow-hidden">
      <div className="hidden w-72 shrink-0 lg:block">
        <EscanorSidebar
          activeId={threadId}
          threads={threads}
          onNew={create}
          onDelete={remove}
          onRename={rename}
        />
      </div>
      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent
          side="left"
          className="w-[min(85vw,20rem)] border-sidebar-border bg-sidebar p-0 lg:hidden [&>button]:text-sidebar-foreground"
        >
          <SheetTitle className="sr-only">Workspace navigation</SheetTitle>
          <SheetDescription className="sr-only">
            Switch conversations, navigate pages, or change theme.
          </SheetDescription>
          <EscanorSidebar
            activeId={threadId}
            threads={threads}
            onNew={create}
            onDelete={remove}
            onRename={rename}
            onNavigate={() => setMenuOpen(false)}
          />
        </SheetContent>
      </Sheet>
      <ChatPanel
        key={threadId}
        thread={current}
        onPersist={persist}
        onOpenMenu={() => setMenuOpen(true)}
      />
    </div>
  );
}
