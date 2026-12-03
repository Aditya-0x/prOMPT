import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  FileCode2,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import type {
  ArchitectureMap,
  Citation,
  ImplementQueryResponse,
  UsageMetrics,
} from "@repo-lens/shared";
import { LAYER_THEMES } from "../lib/layerPalette.js";
import { resolveArchitectureNode } from "../lib/graphLayout.js";
import type { CodeCitationTarget } from "./CodeCitationDrawer.js";

export interface QaTurn {
  id: string;
  query: string;
  answer: ImplementQueryResponse;
  usage: UsageMetrics;
  previousUsage: UsageMetrics | null;
}

export const QA_STARTER_PROMPTS: readonly string[] = [
  "Where do I add a new API endpoint?",
  "Trace the main request flow end-to-end",
  "Where should I add validation or middleware?",
  "How are errors handled across modules?",
];

export const PR_QA_PROMPTS: readonly string[] = [
  "Does this PR break any downstream callers?",
  "Where should I add regression tests for this PR?",
  "Summarize risky edge cases in this diff",
];

export interface ImplementationChatPanelProps {
  architectureMap: ArchitectureMap;
  turns: readonly QaTurn[];
  loading: boolean;
  error: string | null;
  pendingQuery: string | null;
  activeCitation: CodeCitationTarget | null;
  isPrSession?: boolean;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  onAsk: (query: string) => void;
  onFocusModule: (moduleRef: string) => void;
  onOpenCitation: (citation: Citation) => void;
  onRetry?: () => void;
}

function formatNumber(n: number): string {
  return n.toLocaleString("en-US");
}

function formatSignedDelta(delta: number): string {
  if (delta > 0) return `+${formatNumber(delta)}`;
  return formatNumber(delta);
}

function formatCitationRange(citation: Citation): string {
  return `${citation.filePath}:${citation.startLine}-${citation.endLine}`;
}

function EdgeCasesChecklist({
  edgeCases,
  defaultExpanded,
}: {
  edgeCases: readonly string[];
  defaultExpanded: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [checked, setChecked] = useState<Set<number>>(() => new Set());

  if (edgeCases.length === 0) return null;

  function toggleItem(index: number) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  return (
    <div className="rounded-lg border border-zinc-800/90 bg-zinc-950/80">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-medium text-zinc-200 transition hover:bg-zinc-900/60"
      >
        <span className="flex items-center gap-2">
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />
          )}
          <span>Edge Cases &amp; Testing Checklist</span>
          <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
            {checked.size}/{edgeCases.length}
          </span>
        </span>
        <span className="text-[11px] text-zinc-500">
          {expanded ? "Collapse" : "Expand"}
        </span>
      </button>

      {expanded && (
        <ul className="space-y-1.5 border-t border-zinc-800/80 px-3.5 py-3">
          {edgeCases.map((item, idx) => {
            const isChecked = checked.has(idx);
            return (
              <li key={`${idx}-${item.slice(0, 24)}`}>
                <label className="flex cursor-pointer items-start gap-2.5 rounded px-1.5 py-1 text-xs transition hover:bg-zinc-900/50">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => toggleItem(idx)}
                    className="mt-0.5 h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 accent-emerald-500"
                  />
                  <span
                    className={
                      isChecked
                        ? "text-zinc-500 line-through"
                        : "leading-relaxed text-zinc-300"
                    }
                  >
                    {item}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function QueryUsageBadge({
  usage,
  previousUsage,
}: {
  usage: UsageMetrics;
  previousUsage: UsageMetrics | null;
}) {
  const hitRate =
    usage.promptTokenCount > 0
      ? Math.round((usage.cachedContentTokenCount / usage.promptTokenCount) * 100)
      : 0;
  const cachedDelta = previousUsage
    ? usage.cachedContentTokenCount - previousUsage.cachedContentTokenCount
    : usage.cachedContentTokenCount;
  const promptDelta = previousUsage
    ? usage.promptTokenCount - previousUsage.promptTokenCount
    : usage.promptTokenCount;

  return (
    <div
      className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-zinc-400"
      aria-label="Query token and cache metrics"
    >
      <span
        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium ${
          hitRate > 0
            ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
            : "border-amber-500/35 bg-amber-500/10 text-amber-300"
        }`}
      >
        <Zap className="h-3 w-3" />
        <span>{hitRate}% cache hit</span>
      </span>

      <span>
        {formatNumber(usage.cachedContentTokenCount)} /{" "}
        {formatNumber(usage.promptTokenCount)} cached
      </span>

      <span className="text-zinc-600">•</span>

      <span className="text-sky-300">
        +{formatNumber(usage.candidatesTokenCount)} out
      </span>

      {previousUsage && (
        <>
          <span className="text-zinc-600">•</span>
          <span
            title="Token delta compared to previous Gemini request in this session"
            className="text-zinc-400"
          >
            Δ {formatSignedDelta(promptDelta)} prompt ({formatSignedDelta(cachedDelta)} cached)
          </span>
        </>
      )}
    </div>
  );
}

export function ImplementationChatPanel({
  architectureMap,
  turns,
  loading,
  error,
  pendingQuery,
  activeCitation,
  isPrSession = false,
  inputRef,
  onAsk,
  onFocusModule,
  onOpenCitation,
  onRetry,
}: ImplementationChatPanelProps) {
  const [input, setInput] = useState("");
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const starterPrompts = isPrSession ? PR_QA_PROMPTS : QA_STARTER_PROMPTS;

  useEffect(() => {
    const el = bottomRef.current;
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [turns.length, loading]);

  function submitQuery(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed || loading) return;
    setInput("");
    onAsk(trimmed);
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    submitQuery(input);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitQuery(input);
    }
  }

  return (
    <div className="flex h-full w-full flex-col bg-[#09090b]">
      {/* Scrollable Thread */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 lg:px-8">
        <div className="mx-auto max-w-4xl space-y-6">
          {turns.length === 0 && !loading && (
            <div className="rounded-xl border border-zinc-800/90 bg-zinc-950/90 p-6">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10">
                  <Compass className="h-4 w-4 text-sky-400" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Ask &amp; Implement — Grounded Feature Blueprints
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                    Ask where to implement a feature, add validation, or trace data flows across the ingested corpus. Follow-up questions reuse Gemini&apos;s cached repository prefix.
                  </p>
                </div>
              </div>

              <div className="mt-5">
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  {isPrSession ? "PR Review Prompts" : "Onboarding Starters"}
                </div>
                <div className="flex flex-wrap gap-2">
                  {starterPrompts.map((starter) => (
                    <button
                      key={starter}
                      type="button"
                      onClick={() => submitQuery(starter)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/80 px-3 py-1.5 text-xs text-zinc-200 transition hover:border-sky-500/50 hover:bg-sky-500/10 hover:text-sky-200"
                    >
                      <Sparkles className="h-3 w-3 text-sky-400" />
                      <span>{starter}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {turns.map((turn, turnIdx) => {
            const orderedSteps = [...turn.answer.implementationSteps].sort(
              (a, b) => a.stepNumber - b.stepNumber,
            );
            const isLatest = turnIdx === turns.length - 1;

            return (
              <article
                key={turn.id}
                aria-label={`Q&A response for ${turn.query}`}
                className="space-y-4 rounded-xl border border-zinc-800/90 bg-zinc-950/90 p-5 shadow-lg"
              >
                {/* User Question Header */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-800/80 pb-3.5">
                  <div className="flex items-start gap-2.5">
                    <span className="mt-0.5 rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-zinc-300">
                      Q{turnIdx + 1}
                    </span>
                    <h3 className="text-sm font-semibold text-zinc-100">
                      {turn.query}
                    </h3>
                  </div>

                  <QueryUsageBadge
                    usage={turn.usage}
                    previousUsage={turn.previousUsage}
                  />
                </div>

                {/* Direct Architectural Summary Card */}
                <section className="rounded-lg border border-sky-500/25 bg-sky-950/20 p-4">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-sky-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Direct Architectural Answer</span>
                  </div>
                  <p className="text-xs leading-relaxed text-zinc-100">
                    {turn.answer.directAnswer}
                  </p>
                </section>

                {/* Affected Modules Pills */}
                {turn.answer.affectedModules.length > 0 && (
                  <section>
                    <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                      Affected Modules
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {turn.answer.affectedModules.map((moduleRef) => {
                        const matched = resolveArchitectureNode(
                          moduleRef,
                          architectureMap.nodes,
                        );
                        const theme = matched
                          ? LAYER_THEMES[matched.layer]
                          : null;
                        return (
                          <button
                            key={moduleRef}
                            type="button"
                            onClick={() => onFocusModule(moduleRef)}
                            title={
                              matched
                                ? `Focus "${matched.label}" on Architecture Map`
                                : `Search "${moduleRef}" on Architecture Map`
                            }
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                              theme
                                ? `${theme.badgeClass} hover:brightness-125`
                                : "border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-sky-500/50 hover:text-sky-200"
                            }`}
                          >
                            {theme && (
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${theme.dotClass}`}
                              />
                            )}
                            <span>{matched?.label ?? moduleRef}</span>
                            <ArrowUpRight className="h-3 w-3 opacity-75" />
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* Ordered Implementation Blueprint Step Cards */}
                <section className="space-y-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    Implementation Blueprint ({orderedSteps.length} steps)
                  </div>

                  <ol className="space-y-2.5">
                    {orderedSteps.map((step) => (
                      <li
                        key={`${turn.id}-step-${step.stepNumber}`}
                        className="rounded-lg border border-zinc-800/90 bg-zinc-900/45 p-3.5"
                      >
                        <div className="flex items-start gap-2.5">
                          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-zinc-700 bg-zinc-900 font-mono text-[11px] font-semibold text-zinc-200">
                            {step.stepNumber}
                          </span>
                          <div className="min-w-0 flex-1 space-y-2">
                            <div>
                              <h4 className="text-xs font-semibold text-zinc-100">
                                {step.title}
                              </h4>
                              <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                                {step.description}
                              </p>
                            </div>

                            {step.targetCitations.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-0.5">
                                {step.targetCitations.map((citation, cIdx) => {
                                  const isVerified = citation.verified === true;
                                  const isSelected =
                                    activeCitation?.filePath === citation.filePath &&
                                    activeCitation?.startLine === citation.startLine &&
                                    activeCitation?.endLine === citation.endLine;

                                  return (
                                    <button
                                      key={`${citation.filePath}-${citation.startLine}-${cIdx}`}
                                      type="button"
                                      title={citation.reason}
                                      onClick={() => onOpenCitation(citation)}
                                      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px] transition ${
                                        isSelected
                                          ? "border-sky-400 bg-sky-500/20 text-sky-100 ring-1 ring-sky-400/50"
                                          : isVerified
                                            ? "border-zinc-700/90 bg-zinc-950 text-sky-300 hover:border-sky-500/60 hover:bg-sky-500/10"
                                            : "border-amber-500/40 bg-amber-950/25 text-amber-200 hover:border-amber-400"
                                      }`}
                                    >
                                      <FileCode2 className="h-3 w-3 shrink-0 text-zinc-400" />
                                      <span>{formatCitationRange(citation)}</span>
                                      {citation.symbol && (
                                        <span className="text-zinc-400">
                                          ({citation.symbol})
                                        </span>
                                      )}
                                      {isVerified ? (
                                        <span className="inline-flex items-center gap-0.5 rounded border border-emerald-500/35 bg-emerald-500/15 px-1 py-0.2 text-[10px] font-medium text-emerald-300">
                                          <ShieldCheck className="h-2.5 w-2.5" />
                                          Verified
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center gap-0.5 rounded border border-amber-500/40 bg-amber-500/15 px-1 py-0.2 text-[10px] font-medium text-amber-300">
                                          <AlertTriangle className="h-2.5 w-2.5" />
                                          Unverified
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>

                {/* Collapsible Edge Cases & Testing Checklist */}
                <EdgeCasesChecklist
                  edgeCases={turn.answer.edgeCases}
                  defaultExpanded={isLatest}
                />
              </article>
            );
          })}

          {loading && (
            <div className="space-y-3 rounded-xl border border-sky-500/30 bg-sky-950/15 p-5">
              {pendingQuery && (
                <div className="flex items-center gap-2 text-xs font-medium text-zinc-200">
                  <MessageSquarePlus className="h-3.5 w-3.5 text-sky-400" />
                  <span>{pendingQuery}</span>
                </div>
              )}
              <div className="flex items-center gap-2.5 text-xs text-sky-200">
                <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                <span>
                  Querying cached Gemini corpus and verifying file:line citations...
                </span>
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-950/30 p-4 text-xs text-rose-200"
            >
              <span>{error}</span>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-medium text-rose-100 hover:bg-rose-500/25"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Bottom Sticky Prompt Composer */}
      <div className="shrink-0 border-t border-zinc-800/90 bg-zinc-950/95 px-4 py-3 backdrop-blur-md lg:px-8">
        <div className="mx-auto max-w-4xl space-y-2">
          {turns.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
              <span>
                Multi-turn context: {turns.length} prior{" "}
                {turns.length === 1 ? "turn" : "turns"} sent in history
              </span>
              <div className="flex flex-wrap gap-1.5">
                {starterPrompts.slice(0, isPrSession ? 3 : 2).map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={loading}
                    onClick={() => submitQuery(prompt)}
                    className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[10px] text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-200 disabled:opacity-50"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex items-end gap-2">
            <textarea
              ref={inputRef}
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={loading}
              placeholder="Ask where to implement a feature, add validation, or trace a workflow... (Enter to send, Cmd/Ctrl+K to focus)"
              aria-label="Implementation question input"
              className="min-h-[44px] flex-1 resize-none rounded-lg border border-zinc-800 bg-zinc-900/90 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 outline-none transition focus:border-sky-500/70 focus:ring-1 focus:ring-sky-500/40 disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={loading || input.trim().length === 0}
              className="inline-flex h-[44px] shrink-0 items-center gap-1.5 rounded-lg bg-zinc-100 px-4 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              <span>Ask</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
