import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type EdgeTypes,
  type NodeTypes,
} from "@xyflow/react";
import {
  ArrowDownUp,
  ArrowLeftRight,
  Flame,
  GitCompareArrows,
  Maximize2,
  Search,
  X,
} from "lucide-react";
import type {
  ArchitectureEdge,
  ArchitectureMap,
  ArchitectureNode,
  Layer,
  PrAnalysis,
} from "@repo-lens/shared";
import { BLAST_RADIUS_THEMES, LAYER_ORDER, LAYER_THEMES } from "../lib/layerPalette.js";
import {
  layoutArchitectureGraph,
  matchesNodeSearch,
  type LayoutDirection,
  type ModuleFlowNode,
  type RelationshipFlowEdge,
} from "../lib/graphLayout.js";
import { ModuleNode } from "./ModuleNode.js";
import { EdgeSelectContext, RelationshipEdge } from "./RelationshipEdge.js";

const nodeTypes: NodeTypes = {
  module: ModuleNode,
};

const edgeTypes: EdgeTypes = {
  relationship: RelationshipEdge,
};

export interface ArchitectureCanvasProps {
  architectureMap: ArchitectureMap;
  selectedNodeId: string | null;
  focusedNodeId?: string | null;
  focusPulseNonce?: number;
  selectedEdgeId: string | null;
  changedFiles?: readonly string[];
  prAnalysis?: PrAnalysis | null;
  prImpactOnly?: boolean;
  onTogglePrImpactOnly?: () => void;
  onSelectNode: (node: ArchitectureNode) => void;
  onSelectEdge: (edge: ArchitectureEdge) => void;
  onOpenConnectionPicker: () => void;
  onClearSelection: () => void;
}

function ArchitectureCanvasInner({
  architectureMap,
  selectedNodeId,
  focusedNodeId = null,
  focusPulseNonce = 0,
  selectedEdgeId,
  changedFiles,
  prAnalysis = null,
  prImpactOnly = false,
  onTogglePrImpactOnly,
  onSelectNode,
  onSelectEdge,
  onOpenConnectionPicker,
  onClearSelection,
}: ArchitectureCanvasProps) {
  const { fitView } = useReactFlow<ModuleFlowNode, RelationshipFlowEdge>();

  const [direction, setDirection] = useState<LayoutDirection>("TB");
  const [activeLayers, setActiveLayers] = useState<Set<Layer>>(() => new Set());
  const [searchQuery, setSearchQuery] = useState("");
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const focusedIdRef = useRef<string | null>(focusedNodeId);
  focusedIdRef.current = focusedNodeId;

  const changedFileSet = useMemo(
    () => (changedFiles && changedFiles.length > 0 ? new Set(changedFiles) : undefined),
    [changedFiles],
  );

  const affectedNodeIds = useMemo(() => {
    if (!prAnalysis) return undefined;
    const set = new Set(prAnalysis.affectedNodeIds);
    if (changedFileSet && changedFileSet.size > 0) {
      for (const node of architectureMap.nodes) {
        if (node.files.some((f) => changedFileSet.has(f))) {
          set.add(node.id);
        }
      }
    }
    return set;
  }, [prAnalysis, changedFileSet, architectureMap.nodes]);

  // Reset filters when a new architecture map arrives.
  useEffect(() => {
    setActiveLayers(new Set());
    setSearchQuery("");
    setHoveredNodeId(null);
  }, [architectureMap]);

  const layerCounts = useMemo(() => {
    const counts: Record<Layer, number> = {
      frontend: 0,
      backend: 0,
      data: 0,
      infra: 0,
      shared: 0,
      external: 0,
    };
    for (const node of architectureMap.nodes) {
      counts[node.layer] += 1;
    }
    return counts;
  }, [architectureMap.nodes]);

  const visibleArchNodes = useMemo(() => {
    if (activeLayers.size === 0) return architectureMap.nodes;
    return architectureMap.nodes.filter((n) => activeLayers.has(n.layer));
  }, [architectureMap.nodes, activeLayers]);

  const visibleArchEdges = useMemo(() => {
    const visibleIds = new Set(visibleArchNodes.map((n) => n.id));
    return architectureMap.edges.filter(
      (e) => visibleIds.has(e.source) && visibleIds.has(e.target),
    );
  }, [architectureMap.edges, visibleArchNodes]);

  const searchMatchedIds = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return null;
    const matches = new Set<string>();
    for (const node of visibleArchNodes) {
      if (matchesNodeSearch(node, trimmed)) {
        matches.add(node.id);
      }
    }
    return matches;
  }, [searchQuery, visibleArchNodes]);

  const { nodes, edges } = useMemo(
    () =>
      layoutArchitectureGraph(visibleArchNodes, visibleArchEdges, {
        direction,
        selectedNodeId,
        focusedNodeId,
        selectedEdgeId,
        hoveredNodeId,
        searchMatchedIds,
        changedFiles: changedFileSet,
        affectedNodeIds,
        prBlastRadius: prAnalysis?.blastRadius ?? null,
        prImpactOnly,
      }),
    [
      visibleArchNodes,
      visibleArchEdges,
      direction,
      selectedNodeId,
      focusedNodeId,
      selectedEdgeId,
      hoveredNodeId,
      searchMatchedIds,
      changedFileSet,
      affectedNodeIds,
      prAnalysis?.blastRadius,
      prImpactOnly,
    ],
  );

  const handleFitView = useCallback(() => {
    void fitView({ padding: 0.18, duration: 260 });
  }, [fitView]);

  // Refit smoothly when layout direction or layer filter changes (unless focusing a specific node).
  useEffect(() => {
    if (focusedIdRef.current) return;
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.18, duration: 240 });
    }, 40);
    return () => window.clearTimeout(timer);
  }, [direction, activeLayers, architectureMap, fitView]);

  // Center and highlight a node when navigated from Implementation Q&A.
  useEffect(() => {
    if (!focusedNodeId) return;
    setActiveLayers((prev) => (prev.size > 0 ? new Set() : prev));
    const timer = window.setTimeout(() => {
      void fitView({ nodes: [{ id: focusedNodeId }], padding: 0.45, duration: 300 });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [focusedNodeId, focusPulseNonce, fitView]);

  function toggleLayer(layer: Layer) {
    setActiveLayers((prev) => {
      const next = new Set(prev);
      if (next.has(layer)) {
        next.delete(layer);
      } else {
        next.add(layer);
      }
      return next;
    });
  }

  function handleSearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key !== "Enter" || !searchMatchedIds || searchMatchedIds.size === 0) return;
    const firstId = [...searchMatchedIds][0];
    const matchNode = visibleArchNodes.find((n) => n.id === firstId);
    if (matchNode) {
      onSelectNode(matchNode);
      void fitView({ nodes: [{ id: matchNode.id }], padding: 0.4, duration: 260 });
    }
  }

  return (
    <div className="relative flex h-full w-full flex-col bg-[#09090b]">
      {/* Graph Toolbar */}
      <div className="z-10 flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/90 bg-zinc-950/90 px-4 py-2 backdrop-blur-md">
        {/* Left: Layer filter chips */}
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Filter modules by layer"
        >
          <button
            type="button"
            onClick={() => setActiveLayers(new Set())}
            aria-pressed={activeLayers.size === 0}
            className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
              activeLayers.size === 0
                ? "border-zinc-500 bg-zinc-800 text-zinc-100"
                : "border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
            }`}
          >
            All ({architectureMap.nodes.length})
          </button>

          {LAYER_ORDER.map((layer) => {
            const count = layerCounts[layer];
            const theme = LAYER_THEMES[layer];
            const isActive = activeLayers.has(layer);
            return (
              <button
                key={layer}
                type="button"
                onClick={() => toggleLayer(layer)}
                aria-pressed={isActive}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                  isActive
                    ? theme.chipActiveClass
                    : count === 0
                      ? "border-zinc-900 bg-zinc-950 text-zinc-600 hover:border-zinc-800 hover:text-zinc-400"
                      : "border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100"
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${theme.dotClass}`} />
                <span>{theme.label}</span>
                <span className="font-mono text-[10px] opacity-75">{count}</span>
              </button>
            );
          })}
        </div>

        {/* Right: Search, Layout Toggle, Explain Connection, Fit-to-View */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Search Input */}
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-zinc-500" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search nodes, files, exports..."
              aria-label="Search architecture nodes"
              className="h-7 w-52 rounded-md border border-zinc-800 bg-zinc-900/90 pl-8 pr-12 text-xs text-zinc-100 placeholder-zinc-500 outline-none transition focus:border-sky-500/70 focus:ring-1 focus:ring-sky-500/40"
            />
            {searchMatchedIds !== null && (
              <span className="pointer-events-none absolute right-7 font-mono text-[10px] text-zinc-400">
                {searchMatchedIds.size}
              </span>
            )}
            {searchQuery.length > 0 && (
              <button
                type="button"
                aria-label="Clear node search"
                onClick={() => setSearchQuery("")}
                className="absolute right-1.5 rounded p-0.5 text-zinc-500 hover:text-zinc-200"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {/* Layout Direction Toggle */}
          <div
            className="inline-flex rounded-md border border-zinc-800 bg-zinc-900/80 p-0.5"
            role="group"
            aria-label="Graph layout direction"
          >
            <button
              type="button"
              onClick={() => setDirection("TB")}
              aria-pressed={direction === "TB"}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition ${
                direction === "TB"
                  ? "bg-zinc-800 text-zinc-100 shadow-sm"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <ArrowDownUp className="h-3 w-3" />
              <span>Top-Down</span>
            </button>
            <button
              type="button"
              onClick={() => setDirection("LR")}
              aria-pressed={direction === "LR"}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition ${
                direction === "LR"
                  ? "bg-zinc-800 text-zinc-100 shadow-sm"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <ArrowLeftRight className="h-3 w-3" />
              <span>Left-Right</span>
            </button>
          </div>

          {/* Explain Connection Picker CTA */}
          <button
            type="button"
            onClick={onOpenConnectionPicker}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 text-[11px] font-medium text-zinc-200 transition hover:border-violet-500/50 hover:bg-violet-500/10 hover:text-violet-200"
          >
            <GitCompareArrows className="h-3.5 w-3.5 text-violet-400" />
            <span>Explain Connection</span>
          </button>

          {prAnalysis && onTogglePrImpactOnly && (
            <button
              type="button"
              onClick={onTogglePrImpactOnly}
              aria-pressed={prImpactOnly}
              className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium transition ${
                prImpactOnly
                  ? BLAST_RADIUS_THEMES[prAnalysis.blastRadius].badgeClass
                  : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700 hover:text-white"
              }`}
            >
              <Flame className="h-3.5 w-3.5" />
              <span>PR Impact Only</span>
              {affectedNodeIds && (
                <span className="font-mono text-[10px] opacity-80">
                  ({affectedNodeIds.size})
                </span>
              )}
            </button>
          )}

          {/* Fit-to-View */}
          <button
            type="button"
            onClick={handleFitView}
            aria-label="Fit graph to view"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 text-[11px] font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800 hover:text-white"
          >
            <Maximize2 className="h-3 w-3" />
            <span>Fit View</span>
          </button>
        </div>
      </div>

      {/* Canvas Container */}
      <div className="relative min-h-0 flex-1">
        {visibleArchNodes.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <p className="text-sm text-zinc-400">
              No modules match the active layer filters.
            </p>
            <button
              type="button"
              onClick={() => setActiveLayers(new Set())}
              className="rounded-md border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800"
            >
              Reset layer filters
            </button>
          </div>
        ) : (
          <EdgeSelectContext.Provider value={onSelectEdge}>
            <ReactFlow
              colorMode="dark"
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              fitView
              fitViewOptions={{ padding: 0.18 }}
              minZoom={0.2}
              maxZoom={1.8}
              nodesConnectable={false}
              nodesDraggable={false}
              onNodeClick={(_event, flowNode) => {
                onSelectNode(flowNode.data.node);
              }}
              onEdgeClick={(_event, flowEdge) => {
                if (flowEdge.data?.edge) {
                  onSelectEdge(flowEdge.data.edge);
                }
              }}
              onNodeMouseEnter={(_event, flowNode) => {
                setHoveredNodeId(flowNode.id);
              }}
              onNodeMouseLeave={() => {
                setHoveredNodeId(null);
              }}
              onPaneClick={onClearSelection}
              proOptions={{ hideAttribution: true }}
            >
              <Background
                variant={BackgroundVariant.Dots}
                gap={20}
                size={1}
                color="#27272a"
              />
              <Controls showInteractive={false} />
              <MiniMap
                pannable
                zoomable
                bgColor="#111114"
                maskColor="rgba(9, 9, 11, 0.75)"
                nodeColor={(flowNode) => {
                  const layer = (flowNode as ModuleFlowNode).data?.node.layer ?? "shared";
                  return LAYER_THEMES[layer].accentHex;
                }}
              />
            </ReactFlow>
          </EdgeSelectContext.Provider>
        )}

        {/* Repo Summary & Tech Stack Float Bar (Bottom-Left above controls or subtle pill) */}
        <div className="pointer-events-none absolute bottom-3 left-14 z-10 hidden max-w-lg rounded-lg border border-zinc-800/90 bg-zinc-950/90 px-3 py-2 backdrop-blur-md md:block">
          <p className="line-clamp-2 text-[11px] leading-relaxed text-zinc-300">
            {architectureMap.repoSummary}
          </p>
          {architectureMap.techStack.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {architectureMap.techStack.slice(0, 8).map((tech) => (
                <span
                  key={tech}
                  className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400"
                >
                  {tech}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ArchitectureCanvas(props: ArchitectureCanvasProps) {
  return (
    <ReactFlowProvider>
      <ArchitectureCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
