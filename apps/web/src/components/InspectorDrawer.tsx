import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  Box,
  ChevronRight,
  FileCode2,
  GitCompareArrows,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import type {
  ArchitectureEdge,
  ArchitectureMap,
  ArchitectureNode,
  Citation,
  ConnectionExplanation,
} from "@repo-lens/shared";
import { LAYER_THEMES, getRelationshipTheme } from "../lib/layerPalette.js";
import type { CodeCitationTarget } from "./CodeCitationDrawer.js";

export type InspectorState =
  | { kind: "closed" }
  | { kind: "node"; nodeId: string }
  | {
      kind: "connection";
      sourceNodeId: string;
      targetNodeId: string;
      edge?: ArchitectureEdge;
    };

export interface ConnectionQueryState {
  loading: boolean;
  error: string | null;
  data: ConnectionExplanation | null;
}

export interface InspectorDrawerProps {
  state: InspectorState;
  architectureMap: ArchitectureMap;
  changedFiles?: readonly string[];
  connectionState: ConnectionQueryState;
  onClose: () => void;
  onSelectNode: (node: ArchitectureNode) => void;
  onExplainConnection: (
    sourceNodeId: string,
    targetNodeId: string,
    options?: { question?: string; edge?: ArchitectureEdge; forceRefresh?: boolean },
  ) => void;
  onOpenCode: (target: CodeCitationTarget) => void;
}

function formatCitationLabel(citation: Citation): string {
  const span =
    citation.endLine > citation.startLine
      ? `${citation.startLine}-${citation.endLine}`
      : `${citation.startLine}`;
  return `${citation.filePath}:${span}`;
}

export function InspectorDrawer({
  state,
  architectureMap,
  changedFiles,
  connectionState,
  onClose,
  onSelectNode,
  onExplainConnection,
  onOpenCode,
}: InspectorDrawerProps) {
  const [questionInput, setQuestionInput] = useState("");
  const [pickerSource, setPickerSource] = useState("");
  const [pickerTarget, setPickerTarget] = useState("");

  useEffect(() => {
    if (state.kind === "connection") {
      setPickerSource(state.sourceNodeId);
      setPickerTarget(state.targetNodeId);
      setQuestionInput("");
    }
  }, [state]);

  if (state.kind === "closed") return null;

  const nodesById = new Map(architectureMap.nodes.map((n) => [n.id, n]));
  const changedSet = changedFiles ? new Set(changedFiles) : null;

  if (state.kind === "node") {
    const node = nodesById.get(state.nodeId);
    if (!node) return null;

    const theme = LAYER_THEMES[node.layer];
    const incomingEdges = architectureMap.edges.filter((e) => e.target === node.id);
    const outgoingEdges = architectureMap.edges.filter((e) => e.source === node.id);

    const fallbackTarget =
      outgoingEdges[0]?.target ??
      incomingEdges[0]?.source ??
      architectureMap.nodes.find((n) => n.id !== node.id)?.id ??
      node.id;

    return (
      <aside
        aria-label={`Module inspector for ${node.label}`}
        className="flex h-full w-full shrink-0 flex-col border-l border-zinc-800/90 bg-zinc-950/95 sm:w-[410px] lg:w-[440px]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-zinc-800/90 px-4 py-3.5">
          <div className="min-w-0">
            <div className="mb-1.5 flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${theme.badgeClass}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${theme.dotClass}`} />
                {theme.label}
              </span>
              <span className="font-mono text-[11px] text-zinc-500">
                {node.id}
              </span>
            </div>
            <h2 className="truncate text-base font-semibold tracking-tight text-zinc-100">
              {node.label}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="rounded-md p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
          {/* Summary */}
          <section>
            <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Module Summary
            </h3>
            <p className="text-xs leading-relaxed text-zinc-300">
              {node.summary || "No summary provided."}
            </p>
          </section>

          {/* Key Exports */}
          <section>
            <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              <Box className="h-3.5 w-3.5" />
              <span>Key Exports ({node.keyExports.length})</span>
            </h3>
            {node.keyExports.length === 0 ? (
              <p className="text-xs text-zinc-500">No exported symbols listed.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {node.keyExports.map((symbol) => (
                  <span
                    key={symbol}
                    className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-zinc-200"
                  >
                    {symbol}
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* Connected Modules */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Connected Modules
              </h3>
              {architectureMap.nodes.length > 1 && (
                <button
                  type="button"
                  onClick={() => onExplainConnection(node.id, fallbackTarget)}
                  className="inline-flex items-center gap-1 rounded border border-violet-500/35 bg-violet-500/10 px-2 py-0.5 text-[11px] font-medium text-violet-300 transition hover:border-violet-400/60 hover:bg-violet-500/20"
                >
                  <GitCompareArrows className="h-3 w-3" />
                  <span>Explain Connection</span>
                </button>
              )}
            </div>

            {/* Incoming */}
            <div>
              <div className="mb-1.5 text-[11px] font-medium text-zinc-400">
                Incoming ({incomingEdges.length})
              </div>
              {incomingEdges.length === 0 ? (
                <p className="text-xs text-zinc-600">No incoming dependencies.</p>
              ) : (
                <ul className="space-y-1.5">
                  {incomingEdges.map((edge) => {
                    const sourceNode = nodesById.get(edge.source);
                    if (!sourceNode) return null;
                    const sourceTheme = LAYER_THEMES[sourceNode.layer];
                    const relTheme = getRelationshipTheme(edge.relationship);
                    return (
                      <li
                        key={edge.id}
                        className="flex items-center justify-between gap-2 rounded-md border border-zinc-800/80 bg-zinc-900/50 px-2.5 py-2"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectNode(sourceNode)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left hover:text-white"
                        >
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${sourceTheme.dotClass}`}
                          />
                          <span className="truncate text-xs font-medium text-zinc-200">
                            {sourceNode.label}
                          </span>
                          <span
                            className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] ${relTheme.pillClass}`}
                          >
                            {edge.relationship}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onExplainConnection(edge.source, node.id, { edge })
                          }
                          className="shrink-0 rounded border border-zinc-700/80 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-zinc-300 transition hover:border-violet-400/60 hover:text-violet-200"
                        >
                          Explain
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Outgoing */}
            <div>
              <div className="mb-1.5 text-[11px] font-medium text-zinc-400">
                Outgoing ({outgoingEdges.length})
              </div>
              {outgoingEdges.length === 0 ? (
                <p className="text-xs text-zinc-600">No outgoing dependencies.</p>
              ) : (
                <ul className="space-y-1.5">
                  {outgoingEdges.map((edge) => {
                    const targetNode = nodesById.get(edge.target);
                    if (!targetNode) return null;
                    const targetTheme = LAYER_THEMES[targetNode.layer];
                    const relTheme = getRelationshipTheme(edge.relationship);
                    return (
                      <li
                        key={edge.id}
                        className="flex items-center justify-between gap-2 rounded-md border border-zinc-800/80 bg-zinc-900/50 px-2.5 py-2"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectNode(targetNode)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left hover:text-white"
                        >
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${targetTheme.dotClass}`}
                          />
                          <span className="truncate text-xs font-medium text-zinc-200">
                            {targetNode.label}
                          </span>
                          <span
                            className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] ${relTheme.pillClass}`}
                          >
                            {edge.relationship}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onExplainConnection(node.id, edge.target, { edge })
                          }
                          className="shrink-0 rounded border border-zinc-700/80 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-zinc-300 transition hover:border-violet-400/60 hover:text-violet-200"
                        >
                          Explain
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>

          {/* Files */}
          <section>
            <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              <FileCode2 className="h-3.5 w-3.5" />
              <span>Files ({node.files.length})</span>
            </h3>
            {node.files.length === 0 ? (
              <p className="text-xs text-zinc-500">No files mapped to this module.</p>
            ) : (
              <ul className="space-y-1">
                {node.files.map((filePath) => {
                  const isPrChanged = changedSet?.has(filePath) ?? false;
                  return (
                    <li key={filePath}>
                      <button
                        type="button"
                        onClick={() => onOpenCode({ filePath })}
                        className="group flex w-full items-center justify-between gap-2 rounded-md border border-zinc-800/70 bg-zinc-900/40 px-2.5 py-1.5 text-left transition hover:border-sky-500/50 hover:bg-zinc-900"
                      >
                        <span className="truncate font-mono text-[11px] text-zinc-300 group-hover:text-sky-300">
                          {filePath}
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          {isPrChanged && (
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                              modified
                            </span>
                          )}
                          <ChevronRight className="h-3.5 w-3.5 text-zinc-600 group-hover:text-sky-400" />
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </aside>
    );
  }

  // Connection Deep-Dive mode
  const sourceNode = nodesById.get(state.sourceNodeId);
  const targetNode = nodesById.get(state.targetNodeId);
  const matchingEdge =
    state.edge ??
    architectureMap.edges.find(
      (e) => e.source === state.sourceNodeId && e.target === state.targetNodeId,
    );

  function handlePairSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!pickerSource || !pickerTarget || pickerSource === pickerTarget) return;
    const edgeForPair = architectureMap.edges.find(
      (edge) => edge.source === pickerSource && edge.target === pickerTarget,
    );
    const trimmedQ = questionInput.trim();
    onExplainConnection(pickerSource, pickerTarget, {
      question: trimmedQ.length > 0 ? trimmedQ : undefined,
      edge: edgeForPair,
      forceRefresh: trimmedQ.length > 0,
    });
  }

  function handleSwapDirection() {
    if (!pickerSource || !pickerTarget || pickerSource === pickerTarget) return;
    const nextSource = pickerTarget;
    const nextTarget = pickerSource;
    setPickerSource(nextSource);
    setPickerTarget(nextTarget);
    const edgeForPair = architectureMap.edges.find(
      (edge) => edge.source === nextSource && edge.target === nextTarget,
    );
    onExplainConnection(nextSource, nextTarget, { edge: edgeForPair });
  }

  const conn = connectionState.data;

  return (
    <aside
      aria-label="Connection deep-dive inspector"
      className="flex h-full w-full shrink-0 flex-col border-l border-zinc-800/90 bg-zinc-950/95 sm:w-[420px] lg:w-[460px]"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-zinc-800/90 px-4 py-3.5">
        <div className="min-w-0">
          <div className="mb-1.5 flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded border border-violet-500/35 bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-violet-300">
              <Sparkles className="h-3 w-3" />
              Connection Deep-Dive
            </span>
            {matchingEdge && (
              <span
                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                  getRelationshipTheme(matchingEdge.relationship).pillClass
                }`}
              >
                {matchingEdge.relationship}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-zinc-100">
            <button
              type="button"
              onClick={() => sourceNode && onSelectNode(sourceNode)}
              className="truncate hover:text-sky-300 hover:underline"
            >
              {sourceNode?.label ?? state.sourceNodeId}
            </button>
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
            <button
              type="button"
              onClick={() => targetNode && onSelectNode(targetNode)}
              className="truncate hover:text-sky-300 hover:underline"
            >
              {targetNode?.label ?? state.targetNodeId}
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="rounded-md p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Pair Selector + Question Form */}
      <form
        onSubmit={handlePairSubmit}
        className="space-y-2 border-b border-zinc-900 bg-zinc-950/80 px-4 py-3"
      >
        <div className="flex items-center gap-1.5">
          <select
            aria-label="Source module"
            value={pickerSource}
            onChange={(e) => setPickerSource(e.target.value)}
            className="h-7 min-w-0 flex-1 rounded border border-zinc-800 bg-zinc-900 px-2 text-xs text-zinc-200 outline-none focus:border-violet-500"
          >
            {architectureMap.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleSwapDirection}
            title="Swap source and target"
            aria-label="Swap source and target modules"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </button>

          <select
            aria-label="Target module"
            value={pickerTarget}
            onChange={(e) => setPickerTarget(e.target.value)}
            className="h-7 min-w-0 flex-1 rounded border border-zinc-800 bg-zinc-900 px-2 text-xs text-zinc-200 outline-none focus:border-violet-500"
          >
            {architectureMap.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={questionInput}
            onChange={(e) => setQuestionInput(e.target.value)}
            placeholder="Optional focus (e.g. auth headers, retries, schema)"
            aria-label="Optional connection focus question"
            className="h-7 min-w-0 flex-1 rounded border border-zinc-800 bg-zinc-900 px-2.5 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-violet-500"
          />
          <button
            type="submit"
            disabled={
              connectionState.loading ||
              !pickerSource ||
              !pickerTarget ||
              pickerSource === pickerTarget
            }
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded bg-violet-500 px-2.5 text-[11px] font-medium text-white transition hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {connectionState.loading ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Sparkles className="h-3 w-3" />
            )}
            <span>Trace</span>
          </button>
        </div>
      </form>

      {/* Deep-Dive Body */}
      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {matchingEdge?.dataFlow && (
          <section className="rounded-lg border border-zinc-800/80 bg-zinc-900/40 px-3 py-2.5">
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Graph Data Flow
            </div>
            <p className="text-xs leading-relaxed text-zinc-300">
              {matchingEdge.dataFlow}
            </p>
          </section>
        )}

        {connectionState.loading && (
          <div className="flex items-center gap-2.5 rounded-lg border border-violet-500/25 bg-violet-950/20 px-3.5 py-3 text-xs text-violet-200">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-violet-400" />
            <span>Tracing boundary calls and verifying file:line citations...</span>
          </div>
        )}

        {connectionState.error && (
          <div
            role="alert"
            className="space-y-2 rounded-lg border border-rose-500/30 bg-rose-950/30 p-3 text-xs text-rose-200"
          >
            <p>{connectionState.error}</p>
            <button
              type="button"
              onClick={() =>
                onExplainConnection(state.sourceNodeId, state.targetNodeId, {
                  edge: state.edge,
                  forceRefresh: true,
                })
              }
              className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-[11px] font-medium text-rose-100 hover:bg-rose-500/25"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Retry Analysis</span>
            </button>
          </div>
        )}

        {conn && (
          <>
            {/* High-level explanation */}
            <section>
              <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                How They Communicate
              </h3>
              <p className="text-xs leading-relaxed text-zinc-200">
                {conn.explanation}
              </p>
            </section>

            {/* Direct imports */}
            {conn.directImports.length > 0 && (
              <section>
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  Cross-Boundary Imports ({conn.directImports.length})
                </h3>
                <div className="space-y-1.5">
                  {conn.directImports.map((imp, idx) => (
                    <pre
                      key={`${imp}-${idx}`}
                      className="overflow-x-auto rounded border border-zinc-800 bg-zinc-900/90 px-2.5 py-1.5 font-mono text-[11px] text-emerald-300"
                    >
                      {imp}
                    </pre>
                  ))}
                </div>
              </section>
            )}

            {/* Interaction Steps with verified file:line citations */}
            <section>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Execution Trace ({conn.steps.length} steps)
              </h3>
              <ol className="space-y-3">
                {conn.steps.map((step, index) => {
                  const verifiedCitations = step.citations.filter(
                    (c) => c.verified !== false,
                  );
                  return (
                    <li
                      key={index}
                      className="rounded-lg border border-zinc-800/80 bg-zinc-900/40 p-3"
                    >
                      <div className="mb-2 flex items-start gap-2">
                        <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-zinc-800 font-mono text-[10px] font-semibold text-zinc-300">
                          {index + 1}
                        </span>
                        <p className="text-xs leading-relaxed text-zinc-200">
                          {step.description}
                        </p>
                      </div>

                      {verifiedCitations.length > 0 ? (
                        <div className="ml-6 flex flex-wrap gap-1.5">
                          {verifiedCitations.map((citation, cIdx) => (
                            <button
                              key={`${citation.filePath}-${citation.startLine}-${cIdx}`}
                              type="button"
                              title={citation.reason}
                              onClick={() =>
                                onOpenCode({
                                  filePath: citation.filePath,
                                  startLine: citation.startLine,
                                  endLine: citation.endLine,
                                  symbol: citation.symbol,
                                  reason: citation.reason,
                                  verified: citation.verified,
                                })
                              }
                              className="inline-flex items-center gap-1.5 rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] text-sky-300 transition hover:border-sky-400 hover:bg-sky-500/20"
                            >
                              <ShieldCheck className="h-3 w-3 shrink-0 text-emerald-400" />
                              <span>{formatCitationLabel(citation)}</span>
                              {citation.symbol && (
                                <span className="text-zinc-400">
                                  ({citation.symbol})
                                </span>
                              )}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="ml-6 text-[11px] text-zinc-500">
                          No verified source citations for this step.
                        </p>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          </>
        )}

        {/* Fallback edge evidence if connection explanation hasn't loaded yet */}
        {!conn && matchingEdge && matchingEdge.evidence.length > 0 && (
          <section>
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Map Evidence Citations
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {matchingEdge.evidence
                .filter((c) => c.verified !== false)
                .map((citation, idx) => (
                  <button
                    key={`${citation.filePath}-${citation.startLine}-${idx}`}
                    type="button"
                    title={citation.reason}
                    onClick={() =>
                      onOpenCode({
                        filePath: citation.filePath,
                        startLine: citation.startLine,
                        endLine: citation.endLine,
                        symbol: citation.symbol,
                        reason: citation.reason,
                        verified: citation.verified,
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] text-sky-300 transition hover:border-sky-400 hover:bg-sky-500/20"
                  >
                    <ShieldCheck className="h-3 w-3 shrink-0 text-emerald-400" />
                    <span>{formatCitationLabel(citation)}</span>
                  </button>
                ))}
            </div>
          </section>
        )}
      </div>
    </aside>
  );
}
