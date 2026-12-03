import { useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckSquare,
  FileCode2,
  FileDiff,
  GitPullRequest,
  Layers,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type {
  ArchitectureMap,
  ArchitectureNode,
  Citation,
  PrAnalysis,
  PrDiff,
} from "@repo-lens/shared";
import { BLAST_RADIUS_THEMES, LAYER_THEMES } from "../lib/layerPalette.js";
import type { CodeCitationTarget } from "./CodeCitationDrawer.js";

export interface PrOnboardingPanelProps {
  architectureMap: ArchitectureMap;
  prDiff: PrDiff | null;
  prAnalysis: PrAnalysis | null;
  loading: boolean;
  error: string | null;
  onIngestPrUrl: (url: string) => void;
  onLoadSamplePr: () => void;
  onRetryAnalysis: () => void;
  onFocusModule: (moduleIdOrRef: string, options?: { switchTab?: boolean }) => void;
  onInspectWalkthroughStep: (
    citation: Citation,
    matchedNodeId: string | null,
  ) => void;
  onOpenDiffFile: (target: CodeCitationTarget) => void;
}

const EXAMPLE_PR_URL = "https://github.com/honojs/hono/pull/4998";

function findNodeForFile(
  filePath: string,
  nodes: readonly ArchitectureNode[],
): ArchitectureNode | undefined {
  const lower = filePath.toLowerCase();
  return nodes.find((n) => n.files.some((f) => f.toLowerCase() === lower));
}

function formatCitationRange(citation: Citation): string {
  return `${citation.filePath}:${citation.startLine}-${citation.endLine}`;
}

export function PrOnboardingPanel({
  architectureMap,
  prDiff,
  prAnalysis,
  loading,
  error,
  onIngestPrUrl,
  onLoadSamplePr,
  onRetryAnalysis,
  onFocusModule,
  onInspectWalkthroughStep,
  onOpenDiffFile,
}: PrOnboardingPanelProps) {
  const [reviewedSteps, setReviewedSteps] = useState<Set<number>>(() => new Set());

  if (!prDiff) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-xl rounded-xl border border-zinc-800/90 bg-zinc-950/90 p-6 shadow-xl">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-violet-500/30 bg-violet-500/10">
              <GitPullRequest className="h-5 w-5 text-violet-400" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-zinc-100">
                PR Review &amp; Blast Radius Mode
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                The active session was ingested from a repository branch rather than a pull request. Paste any public GitHub PR URL (<code className="rounded bg-zinc-900 px-1 py-0.5 font-mono text-zinc-300">/pull/123</code>) above or try an example below to map its blast radius and guided walkthrough.
              </p>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2.5 border-t border-zinc-800/80 pt-4">
            <button
              type="button"
              onClick={() => onIngestPrUrl(EXAMPLE_PR_URL)}
              className="inline-flex items-center gap-1.5 rounded-md border border-violet-500/40 bg-violet-500/15 px-3 py-1.5 font-mono text-xs text-violet-200 transition hover:border-violet-400/70 hover:bg-violet-500/25"
            >
              <GitPullRequest className="h-3.5 w-3.5" />
              <span>Ingest {EXAMPLE_PR_URL}</span>
            </button>

            <button
              type="button"
              onClick={onLoadSamplePr}
              className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/35 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-200 transition hover:border-sky-400/60 hover:bg-sky-500/20"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Preview Sample PR (#418)</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (loading && !prAnalysis) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <Loader2 className="h-6 w-6 animate-spin text-violet-400" />
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">
            Analyzing PR #{prDiff.prNumber} Blast Radius
          </h2>
          <p className="mt-1 text-xs text-zinc-400">
            Mapping changed files against architectural modules and verifying walkthrough citations...
          </p>
        </div>
      </div>
    );
  }

  if (error && !prAnalysis) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <div
          role="alert"
          className="w-full max-w-lg space-y-3 rounded-xl border border-rose-500/35 bg-rose-950/30 p-5 text-xs text-rose-200"
        >
          <div className="font-semibold text-rose-100">
            Failed to analyze PR #{prDiff.prNumber}
          </div>
          <p>{error}</p>
          <button
            type="button"
            onClick={onRetryAnalysis}
            className="inline-flex items-center gap-1.5 rounded border border-rose-500/40 bg-rose-500/20 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-500/30"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry PR Analysis</span>
          </button>
        </div>
      </div>
    );
  }

  if (!prAnalysis) return null;

  const nodesById = new Map(architectureMap.nodes.map((n) => [n.id, n]));
  const blastTheme = BLAST_RADIUS_THEMES[prAnalysis.blastRadius];

  function toggleReviewed(idx: number) {
    setReviewedSteps((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  }

  return (
    <div className="h-full w-full overflow-y-auto bg-[#09090b] px-4 py-6 lg:px-8">
      <div className="mx-auto max-w-4xl space-y-5">
        {/* PR Header Summary Card */}
        <section className="rounded-xl border border-zinc-800/90 bg-zinc-950/90 p-5 shadow-lg">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded border border-violet-500/35 bg-violet-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-violet-300">
                  <GitPullRequest className="h-3.5 w-3.5" />
                  PR #{prAnalysis.prNumber}
                </span>

                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${blastTheme.badgeClass}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${blastTheme.dotClass}`} />
                  {blastTheme.label}
                </span>
              </div>

              <h2 className="text-base font-semibold tracking-tight text-zinc-100">
                {prAnalysis.title}
              </h2>
            </div>

            <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
              <span className="rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-zinc-300">
                {prAnalysis.changedFiles.length}{" "}
                {prAnalysis.changedFiles.length === 1 ? "file" : "files"} changed
              </span>
              <span className="rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-zinc-300">
                {prAnalysis.affectedNodeIds.length}{" "}
                {prAnalysis.affectedNodeIds.length === 1 ? "module" : "modules"} affected
              </span>
            </div>
          </div>

          <p className="mt-3 text-xs leading-relaxed text-zinc-300">
            {prAnalysis.summary}
          </p>

          {/* Affected Modules Pills */}
          {prAnalysis.affectedNodeIds.length > 0 && (
            <div className="mt-4 border-t border-zinc-800/80 pt-3.5">
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                <Layers className="h-3.5 w-3.5" />
                <span>Affected Architectural Modules</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {prAnalysis.affectedNodeIds.map((nodeId) => {
                  const node = nodesById.get(nodeId);
                  const theme = node ? LAYER_THEMES[node.layer] : null;
                  return (
                    <button
                      key={nodeId}
                      type="button"
                      onClick={() => onFocusModule(nodeId, { switchTab: true })}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                        theme
                          ? `${theme.badgeClass} hover:brightness-125`
                          : "border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-sky-500/50"
                      }`}
                    >
                      {theme && (
                        <span className={`h-1.5 w-1.5 rounded-full ${theme.dotClass}`} />
                      )}
                      <span>{node?.label ?? nodeId}</span>
                      <ArrowUpRight className="h-3 w-3 opacity-75" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Changed Files */}
          {prAnalysis.changedFiles.length > 0 && (
            <div className="mt-4 border-t border-zinc-800/80 pt-3.5">
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                <FileDiff className="h-3.5 w-3.5" />
                <span>Changed Files (Click to Inspect Diff)</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {prAnalysis.changedFiles.map((filePath) => (
                  <button
                    key={filePath}
                    type="button"
                    onClick={() =>
                      onOpenDiffFile({
                        filePath,
                        initialMode: "diff",
                        reason: `Modified in PR #${prAnalysis.prNumber}`,
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded border border-zinc-800 bg-zinc-900/90 px-2.5 py-1 font-mono text-[11px] text-zinc-200 transition hover:border-violet-500/50 hover:text-violet-200"
                  >
                    <FileCode2 className="h-3 w-3 text-violet-400" />
                    <span>{filePath}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Architectural Impact Card */}
        <section className="rounded-xl border border-amber-500/25 bg-amber-950/15 p-5">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300">
            <ShieldAlert className="h-3.5 w-3.5" />
            <span>Architectural Impact</span>
          </div>
          <p className="text-xs leading-relaxed text-zinc-200">
            {prAnalysis.architecturalImpact}
          </p>
        </section>

        {/* Guided Reviewer Walkthrough */}
        <section className="rounded-xl border border-zinc-800/90 bg-zinc-950/90 p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckSquare className="h-4 w-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-zinc-100">
                Guided Reviewer Walkthrough
              </h3>
            </div>
            <span className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-zinc-400">
              {reviewedSteps.size}/{prAnalysis.walkthroughSteps.length} reviewed
            </span>
          </div>

          <ol className="space-y-3">
            {prAnalysis.walkthroughSteps.map((step, index) => {
              const isReviewed = reviewedSteps.has(index);
              const matchedNode = findNodeForFile(
                step.citation.filePath,
                architectureMap.nodes,
              );
              const isVerified = step.citation.verified === true;
              const nodeTheme = matchedNode
                ? LAYER_THEMES[matchedNode.layer]
                : null;

              return (
                <li
                  key={`${step.title}-${index}`}
                  className={`rounded-lg border p-4 transition ${
                    isReviewed
                      ? "border-emerald-500/25 bg-emerald-950/10"
                      : "border-zinc-800 bg-zinc-900/50 hover:border-sky-500/50"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <label
                      className="mt-0.5 flex shrink-0 cursor-pointer items-center"
                      title="Mark step as reviewed"
                    >
                      <input
                        type="checkbox"
                        checked={isReviewed}
                        onChange={() => toggleReviewed(index)}
                        aria-label={`Mark step ${index + 1} reviewed`}
                        className="h-4 w-4 rounded border-zinc-700 bg-zinc-900 accent-emerald-500"
                      />
                    </label>

                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        onInspectWalkthroughStep(
                          step.citation,
                          matchedNode?.id ?? null,
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onInspectWalkthroughStep(
                            step.citation,
                            matchedNode?.id ?? null,
                          );
                        }
                      }}
                      className="min-w-0 flex-1 cursor-pointer text-left"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-zinc-300">
                            Step {index + 1}
                          </span>
                          <h4
                            className={`text-xs font-semibold ${
                              isReviewed
                                ? "text-zinc-400 line-through"
                                : "text-zinc-100"
                            }`}
                          >
                            {step.title}
                          </h4>
                        </div>

                        {matchedNode && nodeTheme && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onFocusModule(matchedNode.id, { switchTab: true });
                            }}
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${nodeTheme.badgeClass}`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${nodeTheme.dotClass}`}
                            />
                            <span>{matchedNode.label}</span>
                            <ArrowUpRight className="h-2.5 w-2.5" />
                          </button>
                        )}
                      </div>

                      <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">
                        {step.explanation}
                      </p>

                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700/90 bg-zinc-950 px-2 py-1 font-mono text-[11px] text-sky-300">
                          <FileCode2 className="h-3 w-3 shrink-0 text-zinc-400" />
                          <span>{formatCitationRange(step.citation)}</span>
                          {step.citation.symbol && (
                            <span className="text-zinc-400">
                              ({step.citation.symbol})
                            </span>
                          )}
                          {isVerified ? (
                            <span className="inline-flex items-center gap-0.5 rounded border border-emerald-500/35 bg-emerald-500/15 px-1 text-[10px] font-medium text-emerald-300">
                              <ShieldCheck className="h-2.5 w-2.5" />
                              Verified
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-0.5 rounded border border-amber-500/40 bg-amber-500/15 px-1 text-[10px] font-medium text-amber-300">
                              <AlertTriangle className="h-2.5 w-2.5" />
                              Unverified
                            </span>
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      </div>
    </div>
  );
}
