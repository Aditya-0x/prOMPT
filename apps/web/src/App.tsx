import { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  GitCompareArrows,
  GitPullRequest,
  Layers,
  Loader2,
  MessageSquareCode,
  Network,
  Sparkles,
  Terminal,
} from "lucide-react";
import type {
  ArchitectureEdge,
  ArchitectureMap,
  ArchitectureNode,
  Citation,
  ConnectionExplanation,
  ConversationTurn,
  FileContentResponse,
  IngestProgressStage,
  IngestResponse,
  PrAnalysis,
  UsageMetrics,
} from "@repo-lens/shared";
import {
  ApiError,
  analyzePullRequest,
  askImplementation,
  explainConnection,
  fetchHealth,
  fetchPrFileDiff,
  fetchSessionFile,
  generateArchitecture,
  streamIngestRepository,
} from "./lib/api.js";
import {
  downloadTextFile,
  generateMermaidFlowchart,
  generateOnboardingMarkdown,
} from "./lib/exporters.js";
import { resolveArchitectureNode } from "./lib/graphLayout.js";
import {
  MOCK_PR_WORKSPACE_DATA,
  MOCK_WORKSPACE_DATA,
  buildMockAskResponse,
  buildMockConnectionFallback,
} from "./lib/mockWorkspace.js";
import {
  RepoInputHeader,
  type HealthState,
  type WorkspacePhase,
} from "./components/RepoInputHeader.js";
import { ArchitectureCanvas } from "./components/ArchitectureCanvas.js";
import {
  InspectorDrawer,
  type ConnectionQueryState,
  type InspectorState,
} from "./components/InspectorDrawer.js";
import {
  CodeCitationDrawer,
  type CodeCitationTarget,
} from "./components/CodeCitationDrawer.js";
import {
  ImplementationChatPanel,
  type QaTurn,
} from "./components/ImplementationChatPanel.js";
import { PrOnboardingPanel } from "./components/PrOnboardingPanel.js";

type WorkspaceTab = "map" | "ask" | "pr";

const PIPELINE_STAGES: ReadonlyArray<{ id: IngestProgressStage; label: string }> = [
  { id: "fetching_metadata", label: "Fetching repo metadata" },
  { id: "downloading_tarball", label: "Downloading tarball" },
  { id: "filtering_files", label: "Filtering & line-stamping files" },
  { id: "building_architecture", label: "Building architecture map with Gemini" },
];

function toErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return fallback;
}

export function App() {
  const [health, setHealth] = useState<HealthState>({ kind: "loading" });
  const [phase, setPhase] = useState<WorkspacePhase>("idle");
  const [ingestStage, setIngestStage] = useState<IngestProgressStage | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("map");
  const [isMockMode, setIsMockMode] = useState(false);
  const [ingestData, setIngestData] = useState<IngestResponse | null>(null);
  const [architectureMap, setArchitectureMap] = useState<ArchitectureMap | null>(
    null,
  );
  const [usage, setUsage] = useState<UsageMetrics | null>(null);

  const [prAnalysis, setPrAnalysis] = useState<PrAnalysis | null>(null);
  const [prAnalysisLoading, setPrAnalysisLoading] = useState(false);
  const [prAnalysisError, setPrAnalysisError] = useState<string | null>(null);
  const [prImpactOnly, setPrImpactOnly] = useState(false);

  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [focusPulseNonce, setFocusPulseNonce] = useState(0);

  const [inspector, setInspector] = useState<InspectorState>({ kind: "closed" });
  const [connectionCache, setConnectionCache] = useState<
    Record<string, ConnectionExplanation>
  >({});
  const [connectionState, setConnectionState] = useState<ConnectionQueryState>({
    loading: false,
    error: null,
    data: null,
  });

  const [qaTurns, setQaTurns] = useState<QaTurn[]>([]);
  const [qaLoading, setQaLoading] = useState(false);
  const [qaError, setQaError] = useState<string | null>(null);
  const [qaPendingQuery, setQaPendingQuery] = useState<string | null>(null);

  const [fileCache, setFileCache] = useState<Record<string, FileContentResponse>>(
    {},
  );
  const [prDiffCache, setPrDiffCache] = useState<Record<string, string>>({});
  const [activeCitation, setActiveCitation] = useState<CodeCitationTarget | null>(
    null,
  );
  const [codeLoading, setCodeLoading] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeData, setCodeData] = useState<FileContentResponse | null>(null);
  const [prDiffLoading, setPrDiffLoading] = useState(false);
  const [prDiffError, setPrDiffError] = useState<string | null>(null);
  const [activePrDiff, setActivePrDiff] = useState<string | null>(null);

  const ingestAbortRef = useRef<AbortController | null>(null);
  const prAbortRef = useRef<AbortController | null>(null);
  const connectionAbortRef = useRef<AbortController | null>(null);
  const askAbortRef = useRef<AbortController | null>(null);
  const fileAbortRef = useRef<AbortController | null>(null);
  const diffAbortRef = useRef<AbortController | null>(null);
  const activeSessionRef = useRef<string | null>(null);
  const lastQaQueryRef = useRef<string | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const qaInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    void (async () => {
      try {
        const payload = await fetchHealth(controller.signal);
        if (!controller.signal.aborted) {
          setHealth({ kind: "ok", payload });
        }
      } catch {
        if (!controller.signal.aborted) {
          setHealth({ kind: "error", message: "API unreachable" });
        }
      }
    })();

    return () => {
      controller.abort();
      ingestAbortRef.current?.abort();
      prAbortRef.current?.abort();
      connectionAbortRef.current?.abort();
      askAbortRef.current?.abort();
      fileAbortRef.current?.abort();
      diffAbortRef.current?.abort();
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
      }
    };
  }, []);

  // Global keyboard shortcuts: Cmd/Ctrl+K focuses Ask input; Esc closes active drawer/inspector.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        if (!architectureMap) return;
        e.preventDefault();
        setActiveTab("ask");
        window.setTimeout(() => {
          qaInputRef.current?.focus();
        }, 20);
        return;
      }

      if (e.key === "Escape") {
        if (activeCitation) {
          setActiveCitation(null);
          return;
        }
        if (inspector.kind !== "closed") {
          setFocusedNodeId(null);
          setInspector({ kind: "closed" });
        }
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [architectureMap, activeCitation, inspector.kind]);

  const resetSessionArtifacts = useCallback(() => {
    prAbortRef.current?.abort();
    connectionAbortRef.current?.abort();
    askAbortRef.current?.abort();
    fileAbortRef.current?.abort();
    diffAbortRef.current?.abort();
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current);
      focusTimerRef.current = null;
    }
    setActiveTab("map");
    setPrAnalysis(null);
    setPrAnalysisLoading(false);
    setPrAnalysisError(null);
    setPrImpactOnly(false);
    setFocusedNodeId(null);
    setInspector({ kind: "closed" });
    setConnectionCache({});
    setConnectionState({ loading: false, error: null, data: null });
    setQaTurns([]);
    setQaLoading(false);
    setQaError(null);
    setQaPendingQuery(null);
    lastQaQueryRef.current = null;
    setFileCache({});
    setPrDiffCache({});
    setActiveCitation(null);
    setCodeError(null);
    setCodeData(null);
    setPrDiffLoading(false);
    setPrDiffError(null);
    setActivePrDiff(null);
  }, []);

  const runPrAnalysis = useCallback(async (sessionId: string, signal?: AbortSignal) => {
    setPrAnalysisLoading(true);
    setPrAnalysisError(null);
    try {
      const prRes = await analyzePullRequest(sessionId, signal);
      if (signal?.aborted || activeSessionRef.current !== sessionId) return;
      setPrAnalysis(prRes.analysis);
      setUsage(prRes.usage);
      setPrAnalysisLoading(false);
    } catch (error) {
      if (signal?.aborted || activeSessionRef.current !== sessionId) return;
      setPrAnalysisLoading(false);
      setPrAnalysisError(toErrorMessage(error, "Failed to analyze pull request"));
    }
  }, []);

  const handleIngestUrl = useCallback(
    async (url: string, subpath?: string) => {
      ingestAbortRef.current?.abort();
      const controller = new AbortController();
      ingestAbortRef.current = controller;

      resetSessionArtifacts();
      activeSessionRef.current = null;
      setIsMockMode(false);
      setIngestData(null);
      setArchitectureMap(null);
      setUsage(null);
      setErrorMessage(null);
      setErrorStatus(null);
      setPhase("ingesting");
      setIngestStage("fetching_metadata");
      setStatusMessage("Fetching repo metadata...");

      try {
        const ingested = await streamIngestRepository(
          { url, ...(subpath ? { subpath } : {}) },
          (evt) => {
            if (!controller.signal.aborted) {
              setIngestStage(evt.stage);
              setStatusMessage(`${evt.label}...`);
            }
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;

        activeSessionRef.current = ingested.sessionId;
        setIngestData(ingested);
        setPhase("analyzing");
        setIngestStage("building_architecture");
        setStatusMessage("Building architecture map with Gemini...");

        const archResponse = await generateArchitecture(
          ingested.sessionId,
          controller.signal,
        );
        if (controller.signal.aborted) return;

        setArchitectureMap(archResponse.architectureMap);
        setUsage(archResponse.usage);
        setPhase("ready");
        setIngestStage(null);
        setStatusMessage(null);

        if (ingested.pr) {
          prAbortRef.current?.abort();
          const prController = new AbortController();
          prAbortRef.current = prController;
          void runPrAnalysis(ingested.sessionId, prController.signal);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        setPhase("error");
        setIngestStage(null);
        setStatusMessage(null);
        setErrorStatus(error instanceof ApiError ? error.status : null);
        setErrorMessage(toErrorMessage(error, "Failed to analyze repository"));
      }
    },
    [resetSessionArtifacts, runPrAnalysis],
  );

  const handleLoadMockWorkspace = useCallback(() => {
    ingestAbortRef.current?.abort();
    resetSessionArtifacts();
    activeSessionRef.current = MOCK_WORKSPACE_DATA.ingest.sessionId;
    setIsMockMode(true);
    setErrorMessage(null);
    setErrorStatus(null);
    setIngestStage(null);
    setStatusMessage(null);
    setIngestData(MOCK_WORKSPACE_DATA.ingest);
    setArchitectureMap(MOCK_WORKSPACE_DATA.architectureMap);
    setUsage(MOCK_WORKSPACE_DATA.initialUsage);
    setPhase("ready");
  }, [resetSessionArtifacts]);

  const handleLoadSamplePr = useCallback(() => {
    ingestAbortRef.current?.abort();
    resetSessionArtifacts();
    activeSessionRef.current = MOCK_PR_WORKSPACE_DATA.ingest.sessionId;
    setIsMockMode(true);
    setErrorMessage(null);
    setErrorStatus(null);
    setIngestStage(null);
    setStatusMessage(null);
    setIngestData(MOCK_PR_WORKSPACE_DATA.ingest);
    setArchitectureMap(MOCK_PR_WORKSPACE_DATA.architectureMap);
    setPrAnalysis(MOCK_PR_WORKSPACE_DATA.prAnalysis ?? null);
    setUsage(MOCK_PR_WORKSPACE_DATA.connectionUsage);
    setActiveTab("pr");
    setPhase("ready");
  }, [resetSessionArtifacts]);

  const handleRetryPrAnalysis = useCallback(() => {
    const sessionId = activeSessionRef.current;
    if (!sessionId || !ingestData?.pr) return;
    prAbortRef.current?.abort();
    const controller = new AbortController();
    prAbortRef.current = controller;
    void runPrAnalysis(sessionId, controller.signal);
  }, [ingestData?.pr, runPrAnalysis]);

  const handleSelectNode = useCallback((node: ArchitectureNode) => {
    connectionAbortRef.current?.abort();
    setFocusedNodeId(node.id);
    setInspector({ kind: "node", nodeId: node.id });
  }, []);

  const handleExplainConnection = useCallback(
    async (
      sourceNodeId: string,
      targetNodeId: string,
      options?: { question?: string; edge?: ArchitectureEdge; forceRefresh?: boolean },
    ) => {
      const sessionId = activeSessionRef.current;
      if (!sessionId) return;

      setInspector({
        kind: "connection",
        sourceNodeId,
        targetNodeId,
        edge: options?.edge,
      });

      const cacheKey = `${sessionId}:${sourceNodeId}->${targetNodeId}:${options?.question ?? ""}`;
      if (!options?.forceRefresh && connectionCache[cacheKey]) {
        setConnectionState({
          loading: false,
          error: null,
          data: connectionCache[cacheKey],
        });
        return;
      }

      if (isMockMode) {
        const mockExplanation = buildMockConnectionFallback(
          sourceNodeId,
          targetNodeId,
          options?.question,
        );
        setConnectionCache((prev) => ({ ...prev, [cacheKey]: mockExplanation }));
        setConnectionState({ loading: false, error: null, data: mockExplanation });
        setUsage(MOCK_WORKSPACE_DATA.connectionUsage);
        return;
      }

      connectionAbortRef.current?.abort();
      const controller = new AbortController();
      connectionAbortRef.current = controller;

      setConnectionState({ loading: true, error: null, data: null });

      try {
        const res = await explainConnection(
          sessionId,
          {
            sourceNodeId,
            targetNodeId,
            ...(options?.question ? { question: options.question } : {}),
          },
          controller.signal,
        );
        if (controller.signal.aborted || activeSessionRef.current !== sessionId) {
          return;
        }
        setConnectionCache((prev) => ({ ...prev, [cacheKey]: res.connection }));
        setConnectionState({ loading: false, error: null, data: res.connection });
        setUsage(res.usage);
      } catch (error) {
        if (controller.signal.aborted) return;
        setConnectionState({
          loading: false,
          error: toErrorMessage(error, "Failed to trace module connection"),
          data: null,
        });
      }
    },
    [connectionCache, isMockMode],
  );

  const handleSelectEdge = useCallback(
    (edge: ArchitectureEdge) => {
      void handleExplainConnection(edge.source, edge.target, { edge });
    },
    [handleExplainConnection],
  );

  const handleOpenConnectionPicker = useCallback(() => {
    if (!architectureMap || architectureMap.nodes.length < 2) return;
    const firstEdge = architectureMap.edges[0];
    if (firstEdge) {
      void handleExplainConnection(firstEdge.source, firstEdge.target, {
        edge: firstEdge,
      });
      return;
    }
    const [first, second] = architectureMap.nodes;
    void handleExplainConnection(first.id, second.id);
  }, [architectureMap, handleExplainConnection]);

  const handleOpenCode = useCallback(
    async (target: CodeCitationTarget) => {
      const sessionId = activeSessionRef.current;
      if (!sessionId) return;

      setActiveCitation(target);
      setCodeError(null);
      setPrDiffError(null);

      const preloadedDiff =
        prDiffCache[target.filePath] ??
        ingestData?.pr?.diffs[target.filePath] ??
        null;
      setActivePrDiff(preloadedDiff);

      if (fileCache[target.filePath]) {
        setCodeLoading(false);
        setCodeData(fileCache[target.filePath]);
        return;
      }

      if (isMockMode) {
        const mockFile = MOCK_WORKSPACE_DATA.files[target.filePath];
        if (mockFile) {
          setFileCache((prev) => ({ ...prev, [target.filePath]: mockFile }));
          setCodeLoading(false);
          setCodeData(mockFile);
        } else {
          setCodeLoading(false);
          setCodeData(null);
          setCodeError(`File ${target.filePath} not found in sample workspace`);
        }
        return;
      }

      fileAbortRef.current?.abort();
      const controller = new AbortController();
      fileAbortRef.current = controller;

      setCodeLoading(true);
      setCodeData(null);

      try {
        const fileRes = await fetchSessionFile(
          sessionId,
          target.filePath,
          controller.signal,
        );
        if (controller.signal.aborted || activeSessionRef.current !== sessionId) {
          return;
        }
        setFileCache((prev) => ({ ...prev, [target.filePath]: fileRes }));
        setCodeLoading(false);
        setCodeData(fileRes);
      } catch (error) {
        if (controller.signal.aborted) return;
        setCodeLoading(false);
        setCodeError(toErrorMessage(error, `Failed to load ${target.filePath}`));
      }
    },
    [fileCache, ingestData?.pr?.diffs, isMockMode, prDiffCache],
  );

  const handleRequestPrDiff = useCallback(
    async (filePath: string) => {
      const sessionId = activeSessionRef.current;
      if (!sessionId || !ingestData?.pr) return;

      const cached = prDiffCache[filePath] ?? ingestData.pr.diffs[filePath];
      if (cached !== undefined) {
        setPrDiffLoading(false);
        setPrDiffError(null);
        setActivePrDiff(cached);
        return;
      }

      if (isMockMode) {
        setPrDiffLoading(false);
        setPrDiffError(`Diff for ${filePath} not found in sample PR`);
        setActivePrDiff(null);
        return;
      }

      diffAbortRef.current?.abort();
      const controller = new AbortController();
      diffAbortRef.current = controller;

      setPrDiffLoading(true);
      setPrDiffError(null);

      try {
        const res = await fetchPrFileDiff(sessionId, filePath, controller.signal);
        if (controller.signal.aborted || activeSessionRef.current !== sessionId) {
          return;
        }
        setPrDiffCache((prev) => ({ ...prev, [res.path]: res.diff }));
        setPrDiffLoading(false);
        setActivePrDiff(res.diff);
      } catch (error) {
        if (controller.signal.aborted) return;
        setPrDiffLoading(false);
        setPrDiffError(toErrorMessage(error, `Failed to load PR diff for ${filePath}`));
      }
    },
    [ingestData?.pr, isMockMode, prDiffCache],
  );

  const handleOpenCitation = useCallback(
    (citation: Citation) => {
      void handleOpenCode({
        filePath: citation.filePath,
        startLine: citation.startLine,
        endLine: citation.endLine,
        symbol: citation.symbol,
        reason: citation.reason,
        verified: citation.verified,
      });
    },
    [handleOpenCode],
  );

  const handleFocusModule = useCallback(
    (moduleRef: string, options?: { switchTab?: boolean }) => {
      if (!architectureMap) return;
      const matched = resolveArchitectureNode(moduleRef, architectureMap.nodes);
      const shouldSwitch = options?.switchTab ?? true;
      if (shouldSwitch) {
        setActiveTab("map");
      }

      if (matched) {
        setFocusedNodeId(matched.id);
        setFocusPulseNonce((n) => n + 1);
        setInspector({ kind: "node", nodeId: matched.id });

        if (focusTimerRef.current !== null) {
          window.clearTimeout(focusTimerRef.current);
        }
        focusTimerRef.current = window.setTimeout(() => {
          setFocusedNodeId((current) => (current === matched.id ? null : current));
        }, 3500);
      }
    },
    [architectureMap],
  );

  const handleInspectWalkthroughStep = useCallback(
    (citation: Citation, matchedNodeId: string | null) => {
      if (matchedNodeId) {
        handleFocusModule(matchedNodeId, { switchTab: false });
      }
      handleOpenCitation(citation);
    },
    [handleFocusModule, handleOpenCitation],
  );

  const handleAsk = useCallback(
    async (query: string) => {
      const sessionId = activeSessionRef.current;
      if (!sessionId) return;

      lastQaQueryRef.current = query;
      setQaError(null);
      setQaPendingQuery(query);
      setQaLoading(true);

      const previousUsage = usage;

      if (isMockMode) {
        const mockRes = buildMockAskResponse(query, qaTurns.length);
        const turn: QaTurn = {
          id: `mock-turn-${qaTurns.length + 1}`,
          query,
          answer: mockRes.answer,
          usage: mockRes.usage,
          previousUsage,
        };
        setQaTurns((prev) => [...prev, turn]);
        setQaLoading(false);
        setQaPendingQuery(null);
        setUsage(mockRes.usage);
        return;
      }

      askAbortRef.current?.abort();
      const controller = new AbortController();
      askAbortRef.current = controller;

      const history: ConversationTurn[] = qaTurns.flatMap((turn) => [
        { role: "user" as const, text: turn.query },
        { role: "model" as const, text: JSON.stringify(turn.answer) },
      ]);

      try {
        const res = await askImplementation(
          sessionId,
          { query, ...(history.length > 0 ? { history } : {}) },
          controller.signal,
        );
        if (controller.signal.aborted || activeSessionRef.current !== sessionId) {
          return;
        }
        const turn: QaTurn = {
          id: `turn-${qaTurns.length + 1}-${Date.now()}`,
          query,
          answer: res.answer,
          usage: res.usage,
          previousUsage,
        };
        setQaTurns((prev) => [...prev, turn]);
        setQaLoading(false);
        setQaPendingQuery(null);
        setUsage(res.usage);
      } catch (error) {
        if (controller.signal.aborted) return;
        setQaLoading(false);
        setQaPendingQuery(null);
        setQaError(toErrorMessage(error, "Failed to answer implementation query"));
      }
    },
    [isMockMode, qaTurns, usage],
  );

  const handleExportMermaid = useCallback(() => {
    if (!architectureMap || !ingestData) return;
    const mmd = generateMermaidFlowchart(architectureMap);
    downloadTextFile(
      `${ingestData.repo.repo}-architecture.mmd`,
      mmd,
      "text/plain;charset=utf-8",
    );
  }, [architectureMap, ingestData]);

  const handleExportGuide = useCallback(() => {
    if (!architectureMap || !ingestData) return;
    const md = generateOnboardingMarkdown({
      repo: ingestData.repo,
      pr: ingestData.pr,
      architectureMap,
      prAnalysis,
    });
    downloadTextFile(
      `${ingestData.repo.repo}-ONBOARDING.md`,
      md,
      "text/markdown;charset=utf-8",
    );
  }, [architectureMap, ingestData, prAnalysis]);

  const selectedNodeId = inspector.kind === "node" ? inspector.nodeId : null;
  const selectedEdgeId =
    inspector.kind === "connection" ? (inspector.edge?.id ?? null) : null;
  const gitRef =
    ingestData?.pr?.headSha ??
    ingestData?.repo.headSha ??
    ingestData?.repo.defaultBranch;

  const isActiveFileInPr = Boolean(
    activeCitation &&
      ingestData?.pr?.changedFiles.some(
        (p) => p.toLowerCase() === activeCitation.filePath.toLowerCase(),
      ),
  );

  const activeStageIndex = ingestStage
    ? PIPELINE_STAGES.findIndex((s) => s.id === ingestStage)
    : -1;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#09090b] text-zinc-100">
      <RepoInputHeader
        health={health}
        phase={phase}
        statusMessage={statusMessage}
        errorMessage={errorMessage}
        errorStatus={errorStatus}
        ingestData={ingestData}
        hasArchitectureMap={Boolean(architectureMap)}
        prAnalysis={prAnalysis}
        prAnalysisLoading={prAnalysisLoading}
        usage={usage}
        isMockMode={isMockMode}
        onIngestUrl={(url, subpath) => void handleIngestUrl(url, subpath)}
        onLoadMockWorkspace={handleLoadMockWorkspace}
        onExportMermaid={handleExportMermaid}
        onExportGuide={handleExportGuide}
      />

      {architectureMap && (
        <nav
          aria-label="Workspace views"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-zinc-800/90 bg-zinc-950/85 px-4 py-1.5 lg:px-5"
        >
          <div className="flex items-center gap-1" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "map"}
              onClick={() => setActiveTab("map")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                activeTab === "map"
                  ? "bg-zinc-800 text-zinc-100 shadow-sm ring-1 ring-zinc-700"
                  : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
              }`}
            >
              <Network className="h-3.5 w-3.5 text-sky-400" />
              <span>Architecture Map</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "ask"}
              onClick={() => setActiveTab("ask")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                activeTab === "ask"
                  ? "bg-zinc-800 text-zinc-100 shadow-sm ring-1 ring-zinc-700"
                  : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
              }`}
            >
              <MessageSquareCode className="h-3.5 w-3.5 text-emerald-400" />
              <span>Ask &amp; Implement</span>
              {qaTurns.length > 0 && (
                <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.2 font-mono text-[10px] text-emerald-300">
                  {qaTurns.length}
                </span>
              )}
              <kbd className="hidden rounded border border-zinc-700 bg-zinc-900 px-1 py-0.2 font-mono text-[9px] text-zinc-400 sm:inline">
                ⌘K
              </kbd>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "pr"}
              onClick={() => setActiveTab("pr")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                activeTab === "pr"
                  ? "bg-zinc-800 text-zinc-100 shadow-sm ring-1 ring-zinc-700"
                  : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
              }`}
            >
              <GitPullRequest className="h-3.5 w-3.5 text-violet-400" />
              <span>PR Review</span>
              {ingestData?.pr && (
                <span className="rounded bg-violet-500/15 px-1.5 py-0.2 font-mono text-[10px] text-violet-300">
                  #{ingestData.pr.prNumber}
                </span>
              )}
            </button>
          </div>

          <div className="hidden items-center gap-2 text-[11px] text-zinc-500 sm:flex">
            {focusedNodeId && (
              <span className="font-mono text-sky-300">
                Focus: {focusedNodeId}
              </span>
            )}
            {activeCitation && (
              <span className="truncate font-mono text-zinc-400">
                Inspecting {activeCitation.filePath}
              </span>
            )}
          </div>
        </nav>
      )}

      <main className="relative flex min-h-0 flex-1 overflow-hidden">
        {architectureMap ? (
          activeTab === "map" ? (
            <>
              <div className="min-w-0 flex-1">
                <ArchitectureCanvas
                  architectureMap={architectureMap}
                  selectedNodeId={selectedNodeId}
                  focusedNodeId={focusedNodeId}
                  focusPulseNonce={focusPulseNonce}
                  selectedEdgeId={selectedEdgeId}
                  changedFiles={ingestData?.pr?.changedFiles}
                  prAnalysis={prAnalysis}
                  prImpactOnly={prImpactOnly}
                  onTogglePrImpactOnly={() => setPrImpactOnly((prev) => !prev)}
                  onSelectNode={handleSelectNode}
                  onSelectEdge={handleSelectEdge}
                  onOpenConnectionPicker={handleOpenConnectionPicker}
                  onClearSelection={() => {
                    setFocusedNodeId(null);
                    setInspector({ kind: "closed" });
                  }}
                />
              </div>

              <InspectorDrawer
                state={inspector}
                architectureMap={architectureMap}
                changedFiles={ingestData?.pr?.changedFiles}
                connectionState={connectionState}
                onClose={() => {
                  setFocusedNodeId(null);
                  setInspector({ kind: "closed" });
                }}
                onSelectNode={handleSelectNode}
                onExplainConnection={(src, tgt, opts) =>
                  void handleExplainConnection(src, tgt, opts)
                }
                onOpenCode={(target) => void handleOpenCode(target)}
              />
            </>
          ) : activeTab === "ask" ? (
            <ImplementationChatPanel
              architectureMap={architectureMap}
              turns={qaTurns}
              loading={qaLoading}
              error={qaError}
              pendingQuery={qaPendingQuery}
              activeCitation={activeCitation}
              isPrSession={Boolean(ingestData?.pr)}
              inputRef={qaInputRef}
              onAsk={(query) => void handleAsk(query)}
              onFocusModule={(ref) => handleFocusModule(ref, { switchTab: true })}
              onOpenCitation={handleOpenCitation}
              onRetry={
                lastQaQueryRef.current
                  ? () => {
                      if (lastQaQueryRef.current) {
                        void handleAsk(lastQaQueryRef.current);
                      }
                    }
                  : undefined
              }
            />
          ) : (
            <PrOnboardingPanel
              architectureMap={architectureMap}
              prDiff={ingestData?.pr ?? null}
              prAnalysis={prAnalysis}
              loading={prAnalysisLoading}
              error={prAnalysisError}
              onIngestPrUrl={(url) => void handleIngestUrl(url)}
              onLoadSamplePr={handleLoadSamplePr}
              onRetryAnalysis={handleRetryPrAnalysis}
              onFocusModule={handleFocusModule}
              onInspectWalkthroughStep={handleInspectWalkthroughStep}
              onOpenDiffFile={(target) => void handleOpenCode(target)}
            />
          )
        ) : phase === "ingesting" || phase === "analyzing" ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6">
            <div className="w-full max-w-md rounded-xl border border-zinc-800/90 bg-zinc-950/90 p-6 shadow-2xl">
              <div className="mb-4 flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10">
                  <Loader2 className="h-5 w-5 animate-spin text-sky-400" />
                </div>
                <div>
                  <h1 className="text-sm font-semibold text-zinc-100">
                    {phase === "ingesting"
                      ? "Ingesting Repository Corpus"
                      : "Building Architecture Map"}
                  </h1>
                  <p className="text-xs text-zinc-400">
                    {statusMessage ?? "Preparing deterministic line-numbered corpus..."}
                  </p>
                </div>
              </div>

              <ol
                aria-label="Ingestion pipeline stages"
                className="space-y-2.5 border-t border-zinc-800/80 pt-4"
              >
                {PIPELINE_STAGES.map((stage, idx) => {
                  const isDone = activeStageIndex > idx;
                  const isCurrent = activeStageIndex === idx;
                  return (
                    <li
                      key={stage.id}
                      data-stage={stage.id}
                      data-status={isDone ? "done" : isCurrent ? "active" : "pending"}
                      className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-xs ${
                        isCurrent
                          ? "border-sky-500/40 bg-sky-950/25 text-sky-100"
                          : isDone
                            ? "border-emerald-500/30 bg-emerald-950/15 text-emerald-200"
                            : "border-zinc-800/80 bg-zinc-900/40 text-zinc-500"
                      }`}
                    >
                      {isDone ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                      ) : isCurrent ? (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-400" />
                      ) : (
                        <span className="h-2 w-2 shrink-0 rounded-full bg-zinc-700" />
                      )}
                      <span className="font-medium">{stage.label}</span>
                    </li>
                  );
                })}
              </ol>
            </div>
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-10">
            <div className="w-full max-w-2xl rounded-xl border border-zinc-800/90 bg-zinc-950/90 p-7 shadow-2xl">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/10">
                  <Layers className="h-4 w-4 text-sky-400" />
                </div>
                <div>
                  <h1 className="text-lg font-semibold tracking-tight text-zinc-100">
                    RepoLens Interactive Architecture Workspace
                  </h1>
                  <p className="text-xs text-zinc-400">
                    Live Codebase &amp; PR Onboarding Agent powered by Gemini long-context caching
                  </p>
                </div>
              </div>

              <div className="mt-6 grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-zinc-800/80 bg-zinc-900/50 p-3.5">
                  <Layers className="mb-2 h-4 w-4 text-sky-400" />
                  <h2 className="text-xs font-semibold text-zinc-200">
                    Layered Module Graph
                  </h2>
                  <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                    Auto-laid-out modules color-coded across frontend, backend, data, infra, shared, and external layers.
                  </p>
                </div>

                <div className="rounded-lg border border-zinc-800/80 bg-zinc-900/50 p-3.5">
                  <GitCompareArrows className="mb-2 h-4 w-4 text-violet-400" />
                  <h2 className="text-xs font-semibold text-zinc-200">
                    Edge Deep-Dives
                  </h2>
                  <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                    Click any edge to trace cross-module calls, HTTP contracts, and DB queries with cached context.
                  </p>
                </div>

                <div className="rounded-lg border border-zinc-800/80 bg-zinc-900/50 p-3.5">
                  <Terminal className="mb-2 h-4 w-4 text-emerald-400" />
                  <h2 className="text-xs font-semibold text-zinc-200">
                    Verified Citations
                  </h2>
                  <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                    Inspect exact file:line citations in a syntax-highlighted drawer aligned to corpus lines.
                  </p>
                </div>
              </div>

              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800/80 pt-4">
                <p className="text-xs text-zinc-500">
                  Submit a public GitHub URL above, pick a preset, or explore the offline sample graph.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleLoadSamplePr}
                    className="inline-flex items-center gap-1.5 rounded-md border border-violet-500/40 bg-violet-500/15 px-3 py-1.5 text-xs font-medium text-violet-200 transition hover:border-violet-400/70 hover:bg-violet-500/25"
                  >
                    <GitPullRequest className="h-3.5 w-3.5" />
                    <span>Preview Sample PR</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadMockWorkspace}
                    className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/40 bg-sky-500/15 px-3.5 py-1.5 text-xs font-medium text-sky-200 transition hover:border-sky-400/70 hover:bg-sky-500/25"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Explore Sample Workspace</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      <CodeCitationDrawer
        target={activeCitation}
        repo={ingestData?.repo ?? null}
        gitRef={gitRef}
        loading={codeLoading}
        error={codeError}
        fileData={codeData}
        isPrChangedFile={isActiveFileInPr}
        prDiff={activePrDiff}
        prDiffLoading={prDiffLoading}
        prDiffError={prDiffError}
        onRequestPrDiff={(filePath) => void handleRequestPrDiff(filePath)}
        onClose={() => setActiveCitation(null)}
      />
    </div>
  );
}
