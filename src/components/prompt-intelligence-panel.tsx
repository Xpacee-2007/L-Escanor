import {
  AlertTriangle,
  CheckCircle2,
  Coins,
  Cpu,
  Layers,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  WandSparkles,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import type { ModelRecommendation, RoutingPolicyConfig } from "@/lib/l-escanor-model-types";
import {
  buildStructuredPrompt,
  MAX_PROMPT_CONSTRAINTS_CHARS,
  MAX_PROMPT_OBJECTIVE_CHARS,
  PROMPT_FORMATS,
  PROMPT_ROLES,
  PROMPT_TONES,
  validatePromptBuildInput,
  type PromptFormatId,
  type PromptRoleId,
  type PromptToneId,
} from "@/lib/l-escanor-prompt-builder";
import {
  extractPromptStructureLocally,
  fieldsToEditableDraft,
  rebuildPromptFromFields,
  type EditableRebuilderDraft,
} from "@/lib/l-escanor-prompt-rebuilder";

export type PromptRecheckResult = {
  success: true;
  originalPrompt: string;
  improvedPrompt: string;
  needsImprovement: boolean;
  issues: string[];
  missingInformation?: string[];
  conflictingRequirements?: string[];
  analysis?: {
    clarity: string;
    completeness: string;
    ambiguity: string;
    missingContext: string;
    unnecessaryWording: string;
    conflictingRequirements: string;
  };
  needsClarification: boolean;
  clarificationQuestion: string;
  originalEstimatedTokens: number;
  improvedEstimatedTokens: number;
  estimatedTokenSavings: number;
  tokenEstimateMethod?: string;
  tokenEstimateNote?: string;
  evaluatedBy?: {
    id: string;
    displayName: string;
    provider: string;
    locality: string;
    tier: string;
  };
  attemptedModels?: string[];
  fallbackUsed?: boolean;
  recommendation?: ModelRecommendation;
  modelRecommendation: string;
  recommendationReason: string;
};

export type PromptActiveTool = "none" | "builder" | "rebuilder" | "rechecker" | "cost";

type PromptIntelligencePanelProps = {
  activeTool: PromptActiveTool;
  onActiveToolChange: (tool: PromptActiveTool) => void;
  chatInputValue: string;
  onApplyToChat: (prompt: string, successMessage: string) => void;
  builderDraft: string;
  onBuilderDraftChange: (value: string) => void;
  recheckerDraft: string;
  onRecheckerDraftChange: (value: string) => void;
  onResetRecheckerResultRef?: React.MutableRefObject<(() => void) | null>;
  policy?: RoutingPolicyConfig | undefined;
  onPolicyPatch?: ((patch: Partial<RoutingPolicyConfig>) => void) | undefined;
};

const EMPTY_REBUILDER_DRAFT: EditableRebuilderDraft = {
  objective: "",
  context: "",
  targetAudience: "",
  requirementsText: "",
  constraintsText: "",
  expectedOutput: "",
  toneAndStyle: "",
};

export function PromptIntelligencePanel({
  activeTool,
  onActiveToolChange,
  chatInputValue,
  onApplyToChat,
  builderDraft,
  onBuilderDraftChange,
  recheckerDraft,
  onRecheckerDraftChange,
  policy,
  onPolicyPatch,
}: PromptIntelligencePanelProps) {
  // Policy preferences (Free-first, Paid disabled by default; synced with parent chat policy when provided)
  const [localOnlyState, setLocalOnlyState] = useState(false);
  const [allowPaidModelsState, setAllowPaidModelsState] = useState(false);
  const localOnly = policy?.localOnly ?? localOnlyState;
  const allowPaidModels = policy?.allowPaidModels ?? allowPaidModelsState;

  const setLocalOnly = useCallback(
    (checked: boolean) => {
      setLocalOnlyState(checked);
      onPolicyPatch?.({ localOnly: checked });
    },
    [onPolicyPatch],
  );

  const setAllowPaidModels = useCallback(
    (checked: boolean) => {
      setAllowPaidModelsState(checked);
      onPolicyPatch?.({ allowPaidModels: checked });
    },
    [onPolicyPatch],
  );

  // Prompt Builder state
  const [builderRole, setBuilderRole] = useState<PromptRoleId>("general");
  const [builderCustomRole, setBuilderCustomRole] = useState("");
  const [builderContext, setBuilderContext] = useState("");
  const [builderAudience, setBuilderAudience] = useState("");
  const [builderFormat, setBuilderFormat] = useState<PromptFormatId>("structured");
  const [builderTone, setBuilderTone] = useState<PromptToneId>("balanced");
  const [builderConstraints, setBuilderConstraints] = useState("");

  // Prompt Rebuilder state
  const [rebuilderSource, setRebuilderSource] = useState("");
  const [rebuilderDraft, setRebuilderDraft] =
    useState<EditableRebuilderDraft>(EMPTY_REBUILDER_DRAFT);
  const [rebuilderMissing, setRebuilderMissing] = useState<string[]>([]);
  const [rebuilderMode, setRebuilderMode] = useState<"none" | "local" | "ai">("none");
  const [rebuilderModelName, setRebuilderModelName] = useState<string | null>(null);
  const [rebuilderBusy, setRebuilderBusy] = useState(false);
  const [rebuilderError, setRebuilderError] = useState<string | null>(null);

  // Prompt Rechecker state
  const [recheckerResult, setRecheckerResult] = useState<PromptRecheckResult | null>(null);
  const [recheckerBusy, setRecheckerBusy] = useState(false);
  const [recheckerError, setRecheckerError] = useState<string | null>(null);
  const [editedImprovedPrompt, setEditedImprovedPrompt] = useState("");
  const [editingImproved, setEditingImproved] = useState(false);
  const [clarificationAnswer, setClarificationAnswer] = useState("");

  const builderInput = useMemo(
    () => ({
      objective: builderDraft,
      role: builderRole,
      customRole: builderCustomRole,
      context: builderContext,
      targetAudience: builderAudience,
      format: builderFormat,
      tone: builderTone,
      constraints: builderConstraints,
    }),
    [
      builderDraft,
      builderRole,
      builderCustomRole,
      builderContext,
      builderAudience,
      builderFormat,
      builderTone,
      builderConstraints,
    ],
  );

  const builderErrors = useMemo(
    () => (builderDraft.trim() ? validatePromptBuildInput(builderInput) : []),
    [builderDraft, builderInput],
  );

  const builtPrompt = useMemo(() => buildStructuredPrompt(builderInput), [builderInput]);

  const rebuiltPrompt = useMemo(() => rebuildPromptFromFields(rebuilderDraft), [rebuilderDraft]);

  const resetPromptBuilder = useCallback(() => {
    onBuilderDraftChange("");
    setBuilderRole("general");
    setBuilderCustomRole("");
    setBuilderContext("");
    setBuilderAudience("");
    setBuilderFormat("structured");
    setBuilderTone("balanced");
    setBuilderConstraints("");
  }, [onBuilderDraftChange]);

  const openRebuilderWithPrompt = useCallback(
    (source: string, runLocalExtract = true) => {
      const cleaned = source.trim();
      setRebuilderSource(source);
      setRebuilderError(null);
      if (cleaned && runLocalExtract) {
        const extracted = extractPromptStructureLocally(cleaned);
        setRebuilderDraft(fieldsToEditableDraft(extracted));
        setRebuilderMissing(extracted.missingInformation);
        setRebuilderMode("local");
        setRebuilderModelName(null);
      } else {
        setRebuilderDraft(EMPTY_REBUILDER_DRAFT);
        setRebuilderMissing([]);
        setRebuilderMode("none");
        setRebuilderModelName(null);
      }
      onActiveToolChange("rebuilder");
    },
    [onActiveToolChange],
  );

  const openRecheckerWithPrompt = useCallback(
    (prompt: string) => {
      onRecheckerDraftChange(prompt);
      setRecheckerResult(null);
      setRecheckerError(null);
      setEditedImprovedPrompt("");
      setEditingImproved(false);
      setClarificationAnswer("");
      onActiveToolChange("rechecker");
    },
    [onActiveToolChange, onRecheckerDraftChange],
  );

  const toggleBuilder = useCallback(() => {
    if (activeTool === "builder") {
      onActiveToolChange("none");
      return;
    }
    if (!builderDraft.trim() && chatInputValue.trim()) {
      onBuilderDraftChange(chatInputValue);
    }
    onActiveToolChange("builder");
  }, [activeTool, builderDraft, chatInputValue, onActiveToolChange, onBuilderDraftChange]);

  const toggleRebuilder = useCallback(() => {
    if (activeTool === "rebuilder") {
      onActiveToolChange("none");
      return;
    }
    const seed = rebuilderSource.trim() || chatInputValue;
    if (seed.trim() && rebuilderMode === "none") {
      openRebuilderWithPrompt(seed, true);
    } else {
      onActiveToolChange("rebuilder");
    }
  }, [
    activeTool,
    chatInputValue,
    onActiveToolChange,
    openRebuilderWithPrompt,
    rebuilderMode,
    rebuilderSource,
  ]);

  const toggleRechecker = useCallback(() => {
    if (activeTool === "rechecker") {
      onActiveToolChange("none");
      return;
    }
    openRecheckerWithPrompt(chatInputValue);
  }, [activeTool, chatInputValue, onActiveToolChange, openRecheckerWithPrompt]);

  const toggleCostAdvisor = useCallback(() => {
    onActiveToolChange(activeTool === "cost" ? "none" : "cost");
  }, [activeTool, onActiveToolChange]);

  const runLocalRebuildExtraction = useCallback(() => {
    if (!rebuilderSource.trim()) {
      toast.error("Enter a prompt to analyze.");
      return;
    }
    setRebuilderError(null);
    const extracted = extractPromptStructureLocally(rebuilderSource);
    setRebuilderDraft(fieldsToEditableDraft(extracted));
    setRebuilderMissing(extracted.missingInformation);
    setRebuilderMode("local");
    setRebuilderModelName(null);
  }, [rebuilderSource]);

  const runAiRebuildExtraction = useCallback(async () => {
    const prompt = rebuilderSource.trim();
    if (!prompt) {
      toast.error("Enter a prompt to analyze.");
      return;
    }

    setRebuilderBusy(true);
    setRebuilderError(null);

    try {
      const response = await fetch("/api/prompt-rebuild", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          localOnly,
          allowPaidModels,
        }),
      });

      const payload = (await response.json().catch(() => null)) as
        | {
            success: true;
            fields: ReturnType<typeof extractPromptStructureLocally>;
            evaluatedBy?: { displayName: string };
          }
        | { success?: false; reason?: string }
        | null;

      if (!response.ok || !payload || payload.success !== true) {
        const message =
          payload && "reason" in payload && payload.reason
            ? payload.reason
            : "AI extraction is unavailable right now.";
        setRebuilderError(message);
        toast.error(message);
        return;
      }

      setRebuilderDraft(fieldsToEditableDraft(payload.fields));
      setRebuilderMissing(payload.fields.missingInformation);
      setRebuilderMode("ai");
      setRebuilderModelName(payload.evaluatedBy?.displayName ?? null);
    } catch {
      const message = "Could not reach the Prompt Rebuilder service.";
      setRebuilderError(message);
      toast.error(message);
    } finally {
      setRebuilderBusy(false);
    }
  }, [allowPaidModels, localOnly, rebuilderSource]);

  const runPromptRecheck = useCallback(
    async (withClarification?: string) => {
      const prompt = recheckerDraft.trim();

      if (!prompt) {
        toast.error("Enter a prompt to recheck.");
        return;
      }

      if (prompt.length > 10_000) {
        toast.error("Prompt exceeds the 10,000-character rechecker limit.");
        return;
      }

      setRecheckerBusy(true);
      setRecheckerError(null);
      setRecheckerResult(null);
      setEditingImproved(false);

      try {
        const response = await fetch("/api/prompt-recheck", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt,
            localOnly,
            allowPaidModels,
            ...(withClarification?.trim() ? { clarificationAnswer: withClarification.trim() } : {}),
          }),
        });
        const payload = (await response.json().catch(() => null)) as
          PromptRecheckResult | { success?: false; reason?: string } | null;

        if (!response.ok || !payload || payload.success !== true) {
          const message =
            payload && "reason" in payload && payload.reason
              ? payload.reason
              : "Prompt rechecking is unavailable right now.";
          setRecheckerError(message);
          toast.error(message);
          return;
        }

        setRecheckerResult(payload);
        setEditedImprovedPrompt(payload.improvedPrompt);
        if (withClarification?.trim()) {
          onRecheckerDraftChange(payload.originalPrompt);
          setClarificationAnswer("");
        }
      } catch {
        const message = "Could not reach the Prompt Rechecker.";
        setRecheckerError(message);
        toast.error(message);
      } finally {
        setRecheckerBusy(false);
      }
    },
    [allowPaidModels, localOnly, onRecheckerDraftChange, recheckerDraft],
  );

  const applyRecheckedPrompt = useCallback(() => {
    if (!recheckerResult) return;
    const candidate = (
      editingImproved ? editedImprovedPrompt : recheckerResult.improvedPrompt
    ).trim();
    if (!candidate) {
      toast.error("Prompt cannot be empty.");
      return;
    }
    onApplyToChat(candidate, "Rechecked prompt added to chat.");
    onActiveToolChange("none");
  }, [editedImprovedPrompt, editingImproved, onActiveToolChange, onApplyToChat, recheckerResult]);

  const diagnosticItems = useMemo(() => {
    if (!recheckerResult?.analysis) return [];
    const entries = [
      { label: "Clarity", value: recheckerResult.analysis.clarity },
      { label: "Completeness", value: recheckerResult.analysis.completeness },
      { label: "Ambiguity", value: recheckerResult.analysis.ambiguity },
      { label: "Missing context", value: recheckerResult.analysis.missingContext },
      { label: "Unnecessary wording", value: recheckerResult.analysis.unnecessaryWording },
      { label: "Conflicts", value: recheckerResult.analysis.conflictingRequirements },
    ];
    return entries.filter((item) => Boolean(item.value));
  }, [recheckerResult]);

  return (
    <div className="mb-3">
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant={activeTool === "builder" ? "solar" : "outline"}
          aria-expanded={activeTool === "builder"}
          onClick={toggleBuilder}
        >
          <WandSparkles className="mr-2 size-4" /> Prompt Builder
        </Button>
        <Button
          type="button"
          size="sm"
          variant={activeTool === "rebuilder" ? "solar" : "outline"}
          aria-expanded={activeTool === "rebuilder"}
          onClick={toggleRebuilder}
          disabled={rebuilderBusy}
        >
          <Layers className="mr-2 size-4" /> Prompt Rebuilder
        </Button>
        <Button
          type="button"
          size="sm"
          variant={activeTool === "rechecker" ? "solar" : "outline"}
          aria-expanded={activeTool === "rechecker"}
          onClick={toggleRechecker}
          disabled={recheckerBusy}
        >
          <ShieldCheck className="mr-2 size-4" /> Prompt Rechecker
        </Button>
        <Button
          type="button"
          size="sm"
          variant={activeTool === "cost" ? "solar" : "outline"}
          aria-expanded={activeTool === "cost"}
          onClick={toggleCostAdvisor}
        >
          <Coins className="mr-2 size-4" /> Cost Advisor
        </Button>
      </div>

      {activeTool === "builder" && (
        <div
          aria-label="Prompt Builder"
          className="solar-card mt-3 space-y-3 rounded-xl border-solar/35 p-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-display font-bold">Prompt Builder</h3>
              <p className="text-xs text-muted-foreground">
                Compose a structured prompt locally without spending AI tokens.
              </p>
            </div>
            {builtPrompt && (
              <span className="text-[11px] font-medium text-muted-foreground">
                ~{builtPrompt.estimatedTokens} est. tokens (char/4 heuristic)
              </span>
            )}
          </div>

          <div>
            <label htmlFor="prompt-builder-draft" className="block text-xs font-semibold">
              Your objective
            </label>
            <textarea
              id="prompt-builder-draft"
              value={builderDraft}
              onChange={(event) => onBuilderDraftChange(event.target.value)}
              placeholder="Describe what you want the AI to do..."
              maxLength={MAX_PROMPT_OBJECTIVE_CHARS + 50}
              className="mt-1 min-h-24 w-full resize-y rounded-md border border-border bg-background p-3 text-sm outline-none focus:ring-2 focus:ring-ring"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="prompt-builder-role" className="block text-xs font-semibold">
                Role
              </label>
              <select
                id="prompt-builder-role"
                value={builderRole}
                onChange={(event) => setBuilderRole(event.target.value as PromptRoleId)}
                className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
              >
                {PROMPT_ROLES.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="prompt-builder-format" className="block text-xs font-semibold">
                Output format
              </label>
              <select
                id="prompt-builder-format"
                value={builderFormat}
                onChange={(event) => setBuilderFormat(event.target.value as PromptFormatId)}
                className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
              >
                {PROMPT_FORMATS.map((format) => (
                  <option key={format.id} value={format.id}>
                    {format.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="prompt-builder-tone" className="block text-xs font-semibold">
                Style
              </label>
              <select
                id="prompt-builder-tone"
                value={builderTone}
                onChange={(event) => setBuilderTone(event.target.value as PromptToneId)}
                className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
              >
                {PROMPT_TONES.map((tone) => (
                  <option key={tone.id} value={tone.id}>
                    {tone.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="prompt-builder-context" className="block text-xs font-semibold">
                Context (optional)
              </label>
              <input
                id="prompt-builder-context"
                type="text"
                value={builderContext}
                onChange={(event) => setBuilderContext(event.target.value)}
                placeholder="e.g. Node 22 + React 19 app"
                className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div>
              <label htmlFor="prompt-builder-audience" className="block text-xs font-semibold">
                Target audience (optional)
              </label>
              <input
                id="prompt-builder-audience"
                type="text"
                value={builderAudience}
                onChange={(event) => setBuilderAudience(event.target.value)}
                placeholder="e.g. Junior backend engineers"
                className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="prompt-builder-custom-role" className="block text-xs font-semibold">
                Custom role (optional)
              </label>
              <input
                id="prompt-builder-custom-role"
                type="text"
                value={builderCustomRole}
                onChange={(event) => setBuilderCustomRole(event.target.value)}
                placeholder="e.g. an experienced React architect"
                className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div>
              <label htmlFor="prompt-builder-constraints" className="block text-xs font-semibold">
                Constraints (optional, one per line)
              </label>
              <textarea
                id="prompt-builder-constraints"
                value={builderConstraints}
                onChange={(event) => setBuilderConstraints(event.target.value)}
                placeholder="e.g. Keep under 150 words"
                maxLength={MAX_PROMPT_CONSTRAINTS_CHARS + 50}
                className="mt-1 h-16 w-full resize-y rounded-md border border-border bg-background p-2 text-xs outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
          </div>

          {builderErrors.length > 0 && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive"
            >
              {builderErrors.join(" ")}
            </div>
          )}

          {builtPrompt && (
            <div className="rounded-lg border border-border bg-muted/40 p-3">
              <p className="text-xs font-semibold text-foreground">Structured preview</p>
              <pre className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-md border border-border bg-background p-2.5 font-sans text-xs text-foreground">
                {builtPrompt.prompt}
              </pre>
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                onActiveToolChange("none");
                resetPromptBuilder();
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!builtPrompt}
              onClick={() => {
                if (!builtPrompt) return;
                openRebuilderWithPrompt(builtPrompt.prompt, true);
              }}
            >
              <Layers className="mr-2 size-4" /> Edit in Rebuilder
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!builtPrompt}
              onClick={() => {
                if (!builtPrompt) return;
                openRecheckerWithPrompt(builtPrompt.prompt);
              }}
            >
              <ShieldCheck className="mr-2 size-4" /> Recheck prompt
            </Button>
            <Button
              type="button"
              size="sm"
              variant="solar"
              disabled={!builtPrompt}
              onClick={() => {
                if (!builtPrompt) return;
                onApplyToChat(builtPrompt.prompt, "Structured prompt added to chat");
                onActiveToolChange("none");
                resetPromptBuilder();
              }}
            >
              <WandSparkles className="mr-2 size-4" /> Build prompt
            </Button>
          </div>
        </div>
      )}

      {activeTool === "rebuilder" && (
        <div
          aria-label="Prompt Rebuilder"
          className="solar-card mt-3 space-y-3 rounded-xl border-solar/35 p-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-display font-bold">Prompt Rebuilder</h3>
              <p className="text-xs text-muted-foreground">
                Extract structure from an existing prompt, review missing details without invention,
                and rebuild cleanly.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px]">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-muted-foreground">
                <input
                  type="checkbox"
                  checked={localOnly}
                  onChange={(e) => setLocalOnly(e.target.checked)}
                />
                Local-only privacy
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-muted-foreground">
                <input
                  type="checkbox"
                  checked={allowPaidModels}
                  onChange={(e) => setAllowPaidModels(e.target.checked)}
                />
                Allow paid models
              </label>
            </div>
          </div>

          <div>
            <label htmlFor="prompt-rebuilder-source" className="block text-xs font-semibold">
              Existing prompt to analyze
            </label>
            <textarea
              id="prompt-rebuilder-source"
              value={rebuilderSource}
              onChange={(event) => setRebuilderSource(event.target.value)}
              placeholder="Paste any existing prompt to extract objective, context, constraints, and missing fields..."
              className="mt-1 min-h-20 w-full resize-y rounded-md border border-border bg-background p-3 text-sm outline-none focus:ring-2 focus:ring-ring"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!rebuilderSource.trim() || rebuilderBusy}
                onClick={runLocalRebuildExtraction}
              >
                <Layers className="mr-2 size-4" /> Analyze locally
              </Button>
              <Button
                type="button"
                size="sm"
                variant="solar"
                disabled={!rebuilderSource.trim() || rebuilderBusy}
                onClick={() => void runAiRebuildExtraction()}
              >
                <Sparkles className="mr-2 size-4" />
                {rebuilderBusy ? "Analyzing..." : "Analyze with AI"}
              </Button>
            </div>
            {rebuilderMode !== "none" && (
              <span className="text-[11px] font-medium text-muted-foreground">
                {rebuilderMode === "ai"
                  ? `AI-assisted extraction${rebuilderModelName ? ` · ${rebuilderModelName}` : ""}`
                  : "Local deterministic extraction"}
              </span>
            )}
          </div>

          {rebuilderError && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive"
            >
              {rebuilderError}
            </div>
          )}

          {rebuilderMissing.length > 0 && (
            <div className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs">
              <p className="flex items-center gap-1.5 font-semibold text-foreground">
                <AlertTriangle className="size-3.5 text-warning" /> Missing or unspecified
                information (not invented)
              </p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-muted-foreground">
                {rebuilderMissing.map((item, idx) => (
                  <li key={`${idx}-${item}`}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="rebuilder-objective" className="block text-xs font-semibold">
                Objective
              </label>
              <textarea
                id="rebuilder-objective"
                value={rebuilderDraft.objective}
                onChange={(e) =>
                  setRebuilderDraft((prev) => ({ ...prev, objective: e.target.value }))
                }
                placeholder="Primary goal extracted from the prompt..."
                className="mt-1 min-h-16 w-full resize-y rounded-md border border-border bg-background p-2 text-xs outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div>
              <label htmlFor="rebuilder-context" className="block text-xs font-semibold">
                Context
              </label>
              <textarea
                id="rebuilder-context"
                value={rebuilderDraft.context}
                onChange={(e) =>
                  setRebuilderDraft((prev) => ({ ...prev, context: e.target.value }))
                }
                placeholder="Missing — add background if needed"
                className="mt-1 h-16 w-full resize-y rounded-md border border-border bg-background p-2 text-xs outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div>
              <label htmlFor="rebuilder-audience" className="block text-xs font-semibold">
                Target audience
              </label>
              <input
                id="rebuilder-audience"
                type="text"
                value={rebuilderDraft.targetAudience}
                onChange={(e) =>
                  setRebuilderDraft((prev) => ({ ...prev, targetAudience: e.target.value }))
                }
                placeholder="Missing — specify audience"
                className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div>
              <label htmlFor="rebuilder-requirements" className="block text-xs font-semibold">
                Requirements (one per line)
              </label>
              <textarea
                id="rebuilder-requirements"
                value={rebuilderDraft.requirementsText}
                onChange={(e) =>
                  setRebuilderDraft((prev) => ({ ...prev, requirementsText: e.target.value }))
                }
                placeholder="Missing — add explicit requirements"
                className="mt-1 h-16 w-full resize-y rounded-md border border-border bg-background p-2 text-xs outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div>
              <label htmlFor="rebuilder-constraints" className="block text-xs font-semibold">
                Constraints (one per line)
              </label>
              <textarea
                id="rebuilder-constraints"
                value={rebuilderDraft.constraintsText}
                onChange={(e) =>
                  setRebuilderDraft((prev) => ({ ...prev, constraintsText: e.target.value }))
                }
                placeholder="Missing — add limits or exclusions"
                className="mt-1 h-16 w-full resize-y rounded-md border border-border bg-background p-2 text-xs outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div>
              <label htmlFor="rebuilder-output" className="block text-xs font-semibold">
                Expected output
              </label>
              <input
                id="rebuilder-output"
                type="text"
                value={rebuilderDraft.expectedOutput}
                onChange={(e) =>
                  setRebuilderDraft((prev) => ({ ...prev, expectedOutput: e.target.value }))
                }
                placeholder="Missing — e.g. Markdown table, JSON"
                className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div>
              <label htmlFor="rebuilder-tone" className="block text-xs font-semibold">
                Tone and style
              </label>
              <input
                id="rebuilder-tone"
                type="text"
                value={rebuilderDraft.toneAndStyle}
                onChange={(e) =>
                  setRebuilderDraft((prev) => ({ ...prev, toneAndStyle: e.target.value }))
                }
                placeholder="Missing — e.g. concise, technical"
                className="mt-1 h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
          </div>

          {rebuiltPrompt && (
            <div className="rounded-lg border border-border bg-muted/40 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-foreground">Rebuilt prompt preview</p>
                <span className="text-[11px] text-muted-foreground">
                  ~{rebuiltPrompt.estimatedTokens} est. tokens (char/4 heuristic)
                </span>
              </div>
              <pre className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-md border border-border bg-background p-2.5 font-sans text-xs text-foreground">
                {rebuiltPrompt.prompt}
              </pre>
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onActiveToolChange("none")}
            >
              Close
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!rebuiltPrompt}
              onClick={() => {
                if (!rebuiltPrompt) return;
                openRecheckerWithPrompt(rebuiltPrompt.prompt);
              }}
            >
              <ShieldCheck className="mr-2 size-4" /> Recheck rebuilt prompt
            </Button>
            <Button
              type="button"
              variant="solar"
              size="sm"
              disabled={!rebuiltPrompt}
              onClick={() => {
                if (!rebuiltPrompt) return;
                onApplyToChat(rebuiltPrompt.prompt, "Rebuilt prompt added to chat.");
                onActiveToolChange("none");
              }}
            >
              Use rebuilt prompt in chat
            </Button>
          </div>
        </div>
      )}

      {activeTool === "rechecker" && (
        <div
          aria-label="Prompt Rechecker"
          className="solar-card mt-3 space-y-3 rounded-xl border-solar/35 p-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-display font-bold">Prompt Rechecker</h3>
              <p className="text-xs text-muted-foreground">
                Analyzes clarity, completeness, ambiguity, missing context, redundancy, and
                conflicts using local-first, free-first models.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px]">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-muted-foreground">
                <input
                  type="checkbox"
                  checked={localOnly}
                  onChange={(e) => setLocalOnly(e.target.checked)}
                />
                Local-only privacy
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-muted-foreground">
                <input
                  type="checkbox"
                  checked={allowPaidModels}
                  onChange={(e) => setAllowPaidModels(e.target.checked)}
                />
                Allow paid models
              </label>
              <span className="font-medium text-muted-foreground">
                {recheckerDraft.trim().length} / 10,000 chars
              </span>
            </div>
          </div>

          <label htmlFor="prompt-rechecker-draft" className="block text-xs font-semibold">
            Prompt to recheck
          </label>
          <textarea
            id="prompt-rechecker-draft"
            value={recheckerDraft}
            onChange={(event) => onRecheckerDraftChange(event.target.value)}
            placeholder="Paste or write a prompt to check before sending..."
            className="min-h-24 w-full resize-y rounded-md border border-border bg-background p-3 text-sm outline-none focus:ring-2 focus:ring-ring"
          />

          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                onActiveToolChange("none");
                setRecheckerResult(null);
                setRecheckerError(null);
              }}
            >
              Close
            </Button>
            <Button
              type="button"
              size="sm"
              variant="solar"
              disabled={recheckerBusy || !recheckerDraft.trim()}
              onClick={() => void runPromptRecheck()}
            >
              <ShieldCheck className="mr-2 size-4" />
              {recheckerBusy ? "Rechecking..." : "Recheck prompt"}
            </Button>
          </div>

          {recheckerError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
            >
              <span>{recheckerError}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => openRebuilderWithPrompt(recheckerDraft, true)}
              >
                Open in Prompt Rebuilder (local)
              </Button>
            </div>
          )}

          {recheckerResult && (
            <div className="space-y-3 rounded-lg border border-border bg-muted/40 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wide text-foreground">
                  <CheckCircle2 className="size-3.5 text-solar-deep dark:text-solar" />
                  {recheckerResult.needsClarification
                    ? "Clarification needed"
                    : recheckerResult.needsImprovement
                      ? "Suggested improvement"
                      : "Prompt is already clear"}
                </span>
                <span className="text-xs text-muted-foreground">
                  Est. {recheckerResult.originalEstimatedTokens} →{" "}
                  {recheckerResult.improvedEstimatedTokens} tokens (char/4 heuristic)
                  {recheckerResult.estimatedTokenSavings > 0
                    ? ` (${recheckerResult.estimatedTokenSavings} fewer)`
                    : recheckerResult.estimatedTokenSavings < 0
                      ? ` (+${Math.abs(recheckerResult.estimatedTokenSavings)} more)`
                      : " (unchanged)"}
                </span>
              </div>

              {recheckerResult.needsClarification && (
                <div className="space-y-2 rounded-md border border-solar/40 bg-background p-2.5 text-xs">
                  <p className="font-semibold text-foreground">Clarification question:</p>
                  <p className="text-muted-foreground">{recheckerResult.clarificationQuestion}</p>
                  <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                    <label htmlFor="rechecker-clarification-input" className="sr-only">
                      Your clarification
                    </label>
                    <input
                      id="rechecker-clarification-input"
                      type="text"
                      value={clarificationAnswer}
                      onChange={(e) => setClarificationAnswer(e.target.value)}
                      placeholder="Provide clarification to refine..."
                      className="h-8 flex-1 rounded-md border border-border bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={recheckerBusy || !clarificationAnswer.trim()}
                      onClick={() => void runPromptRecheck(clarificationAnswer)}
                    >
                      <RefreshCw className="mr-1.5 size-3.5" /> Re-check with clarification
                    </Button>
                  </div>
                </div>
              )}

              {diagnosticItems.length > 0 && (
                <div className="grid gap-2 sm:grid-cols-2">
                  {diagnosticItems.map((item) => (
                    <div
                      key={item.label}
                      className="rounded-md border border-border bg-background p-2 text-xs"
                    >
                      <p className="font-semibold text-foreground">{item.label}</p>
                      <p className="mt-0.5 text-muted-foreground">{item.value}</p>
                    </div>
                  ))}
                </div>
              )}

              {recheckerResult.issues.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-foreground">Notes:</p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                    {recheckerResult.issues.map((issue, index) => (
                      <li key={`${index}-${issue}`}>{issue}</li>
                    ))}
                  </ul>
                </div>
              )}

              {(recheckerResult.missingInformation?.length ?? 0) > 0 && (
                <div>
                  <p className="text-xs font-semibold text-foreground">Missing information:</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                    {recheckerResult.missingInformation?.map((item, idx) => (
                      <li key={`${idx}-${item}`}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {(recheckerResult.conflictingRequirements?.length ?? 0) > 0 && (
                <div className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">
                  <p className="font-semibold text-foreground">Conflicting requirements:</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
                    {recheckerResult.conflictingRequirements?.map((item, idx) => (
                      <li key={`${idx}-${item}`}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {!recheckerResult.needsClarification && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-foreground">
                      {recheckerResult.needsImprovement ? "Improved prompt:" : "Validated prompt:"}
                    </p>
                    <button
                      type="button"
                      onClick={() => setEditingImproved((prev) => !prev)}
                      className="cursor-pointer text-[11px] font-semibold text-solar-deep underline dark:text-solar"
                    >
                      {editingImproved ? "View preview" : "Edit before using"}
                    </button>
                  </div>
                  {editingImproved ? (
                    <textarea
                      aria-label="Edit improved prompt"
                      value={editedImprovedPrompt}
                      onChange={(e) => setEditedImprovedPrompt(e.target.value)}
                      className="min-h-24 w-full resize-y rounded-md border border-border bg-background p-2.5 text-xs outline-none focus:ring-2 focus:ring-ring"
                    />
                  ) : (
                    <pre className="whitespace-pre-wrap rounded-md border border-border bg-background p-2.5 font-sans text-xs text-foreground">
                      {editedImprovedPrompt || recheckerResult.improvedPrompt}
                    </pre>
                  )}
                </div>
              )}

              <div className="rounded-md border border-border bg-background p-2.5 text-[11px] text-muted-foreground">
                {recheckerResult.evaluatedBy && (
                  <p className="flex items-center gap-1.5 text-foreground">
                    <Cpu className="size-3.5 text-solar-deep dark:text-solar" />
                    <span>
                      Evaluated by: <strong>{recheckerResult.evaluatedBy.displayName}</strong> (
                      {recheckerResult.evaluatedBy.tier}
                      {recheckerResult.fallbackUsed ? " · fallback used" : ""})
                    </span>
                  </p>
                )}
                <p className="mt-1">
                  Recommended for prompt: <strong>{recheckerResult.modelRecommendation}</strong>
                  {recheckerResult.recommendation && (
                    <> ({recheckerResult.recommendation.availabilityStatus})</>
                  )}{" "}
                  — {recheckerResult.recommendationReason}
                </p>
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                {!recheckerResult.needsClarification && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        openRebuilderWithPrompt(
                          editedImprovedPrompt || recheckerResult.improvedPrompt,
                          true,
                        )
                      }
                    >
                      <Layers className="mr-2 size-4" /> Open in Rebuilder
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        onBuilderDraftChange(
                          editedImprovedPrompt || recheckerResult.improvedPrompt,
                        );
                        onActiveToolChange("builder");
                      }}
                    >
                      <WandSparkles className="mr-2 size-4" /> Rebuild in Prompt Builder
                    </Button>
                    <Button type="button" size="sm" variant="solar" onClick={applyRecheckedPrompt}>
                      Use in chat
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
