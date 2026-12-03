import dagre from "dagre";
import { MarkerType, Position, type Edge, type Node } from "@xyflow/react";
import type { ArchitectureEdge, ArchitectureNode } from "@repo-lens/shared";
import { getRelationshipTheme, type BlastRadiusLevel } from "./layerPalette.js";

export type LayoutDirection = "TB" | "LR";
export type HighlightState = "default" | "active" | "neighbor" | "dimmed";

export const NODE_WIDTH = 280;
export const NODE_HEIGHT = 114;

export type ModuleNodeData = {
  node: ArchitectureNode;
  direction: LayoutDirection;
  highlightState: HighlightState;
  isSelected: boolean;
  isFocused: boolean;
  isSearchMatch: boolean;
  prTouchedCount: number;
  blastRadius: BlastRadiusLevel | null;
};

export type RelationshipEdgeData = {
  edge: ArchitectureEdge;
  highlightState: HighlightState;
  isSelected: boolean;
};

export type ModuleFlowNode = Node<ModuleNodeData, "module">;
export type RelationshipFlowEdge = Edge<RelationshipEdgeData, "relationship">;

export interface DependencyLookup {
  neighborsByNode: Map<string, Set<string>>;
  incomingByNode: Map<string, ArchitectureEdge[]>;
  outgoingByNode: Map<string, ArchitectureEdge[]>;
  edgesByNode: Map<string, Set<string>>;
}

/** Precompute adjacency and incoming/outgoing edge lists for hover highlighting and inspection. */
export function buildDependencyLookup(
  nodes: readonly ArchitectureNode[],
  edges: readonly ArchitectureEdge[],
): DependencyLookup {
  const validIds = new Set(nodes.map((n) => n.id));
  const neighborsByNode = new Map<string, Set<string>>();
  const incomingByNode = new Map<string, ArchitectureEdge[]>();
  const outgoingByNode = new Map<string, ArchitectureEdge[]>();
  const edgesByNode = new Map<string, Set<string>>();

  for (const node of nodes) {
    neighborsByNode.set(node.id, new Set());
    incomingByNode.set(node.id, []);
    outgoingByNode.set(node.id, []);
    edgesByNode.set(node.id, new Set());
  }

  for (const edge of edges) {
    if (!validIds.has(edge.source) || !validIds.has(edge.target)) continue;
    neighborsByNode.get(edge.source)?.add(edge.target);
    neighborsByNode.get(edge.target)?.add(edge.source);
    outgoingByNode.get(edge.source)?.push(edge);
    incomingByNode.get(edge.target)?.push(edge);
    edgesByNode.get(edge.source)?.add(edge.id);
    edgesByNode.get(edge.target)?.add(edge.id);
  }

  return { neighborsByNode, incomingByNode, outgoingByNode, edgesByNode };
}

export interface LayoutOptions {
  direction: LayoutDirection;
  selectedNodeId: string | null;
  focusedNodeId?: string | null;
  selectedEdgeId: string | null;
  hoveredNodeId: string | null;
  searchMatchedIds: ReadonlySet<string> | null;
  changedFiles?: ReadonlySet<string>;
  affectedNodeIds?: ReadonlySet<string>;
  prBlastRadius?: BlastRadiusLevel | null;
  prImpactOnly?: boolean;
}

/**
 * Lay out architecture nodes and edges with dagre and build React Flow models.
 * Edges pointing to unknown node IDs are skipped safely so dagre never creates phantom nodes.
 */
export function layoutArchitectureGraph(
  archNodes: readonly ArchitectureNode[],
  archEdges: readonly ArchitectureEdge[],
  options: LayoutOptions,
): { nodes: ModuleFlowNode[]; edges: RelationshipFlowEdge[] } {
  const {
    direction,
    selectedNodeId,
    focusedNodeId = null,
    selectedEdgeId,
    hoveredNodeId,
    searchMatchedIds,
    changedFiles,
    affectedNodeIds,
    prBlastRadius = null,
    prImpactOnly = false,
  } = options;

  const validIds = new Set(archNodes.map((n) => n.id));
  const validEdges = archEdges.filter((e) => validIds.has(e.source) && validIds.has(e.target));

  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));
  graph.setGraph({
    rankdir: direction,
    nodesep: direction === "TB" ? 56 : 44,
    ranksep: direction === "TB" ? 92 : 116,
    edgesep: 28,
    marginx: 32,
    marginy: 32,
  });

  for (const node of archNodes) {
    graph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }
  for (const edge of validEdges) {
    graph.setEdge(edge.source, edge.target);
  }

  dagre.layout(graph);

  const lookup = buildDependencyLookup(archNodes, validEdges);
  const activeFocusId = hoveredNodeId;
  const focusNeighbors = activeFocusId ? (lookup.neighborsByNode.get(activeFocusId) ?? new Set()) : null;
  const focusEdges = activeFocusId ? (lookup.edgesByNode.get(activeFocusId) ?? new Set()) : null;

  const sourcePosition = direction === "TB" ? Position.Bottom : Position.Right;
  const targetPosition = direction === "TB" ? Position.Top : Position.Left;

  const nodes: ModuleFlowNode[] = archNodes.map((node) => {
    const pos = graph.node(node.id);
    const x = (pos?.x ?? 0) - NODE_WIDTH / 2;
    const y = (pos?.y ?? 0) - NODE_HEIGHT / 2;

    const isSearchMatch = searchMatchedIds ? searchMatchedIds.has(node.id) : false;

    const isAffected = affectedNodeIds ? affectedNodeIds.has(node.id) : false;

    let highlightState: HighlightState = "default";
    if (activeFocusId !== null) {
      if (node.id === activeFocusId) {
        highlightState = "active";
      } else if (focusNeighbors?.has(node.id)) {
        highlightState = "neighbor";
      } else {
        highlightState = "dimmed";
      }
    } else if (prImpactOnly && affectedNodeIds && affectedNodeIds.size > 0) {
      if (!isAffected) {
        highlightState = "dimmed";
      } else if (searchMatchedIds !== null) {
        highlightState = isSearchMatch ? "active" : "dimmed";
      } else {
        highlightState = "active";
      }
    } else if (searchMatchedIds !== null) {
      highlightState = isSearchMatch ? "active" : "dimmed";
    }

    let prTouchedCount = 0;
    if (changedFiles && changedFiles.size > 0) {
      for (const filePath of node.files) {
        if (changedFiles.has(filePath)) prTouchedCount++;
      }
    }

    return {
      id: node.id,
      type: "module",
      position: { x, y },
      initialWidth: NODE_WIDTH,
      initialHeight: NODE_HEIGHT,
      sourcePosition,
      targetPosition,
      selected: node.id === selectedNodeId,
      data: {
        node,
        direction,
        highlightState,
        isSelected: node.id === selectedNodeId,
        isFocused: node.id === focusedNodeId,
        isSearchMatch,
        prTouchedCount,
        blastRadius: isAffected ? prBlastRadius : null,
      },
    };
  });

  const edges: RelationshipFlowEdge[] = validEdges.map((edge) => {
    const theme = getRelationshipTheme(edge.relationship);
    const isSelected = edge.id === selectedEdgeId;

    let highlightState: HighlightState = "default";
    if (activeFocusId !== null) {
      highlightState = focusEdges?.has(edge.id) ? "active" : "dimmed";
    } else if (prImpactOnly && affectedNodeIds && affectedNodeIds.size > 0) {
      highlightState =
        affectedNodeIds.has(edge.source) && affectedNodeIds.has(edge.target)
          ? "active"
          : "dimmed";
    } else if (searchMatchedIds !== null) {
      highlightState =
        searchMatchedIds.has(edge.source) && searchMatchedIds.has(edge.target) ? "default" : "dimmed";
    }

    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: "relationship",
      animated: true,
      selected: isSelected,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 16,
        height: 16,
        color: isSelected ? "#f4f4f5" : theme.strokeHex,
      },
      data: {
        edge,
        highlightState,
        isSelected,
      },
    };
  });

  return { nodes, edges };
}

/** Check whether a module matches a user search query across title, summary, exports, or files. */
export function matchesNodeSearch(node: ArchitectureNode, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  if (node.label.toLowerCase().includes(q)) return true;
  if (node.id.toLowerCase().includes(q)) return true;
  if (node.summary.toLowerCase().includes(q)) return true;
  if (node.layer.toLowerCase().includes(q)) return true;
  if (node.keyExports.some((exp) => exp.toLowerCase().includes(q))) return true;
  if (node.files.some((f) => f.toLowerCase().includes(q))) return true;
  return false;
}

/** Resolve an affectedModules reference (id, label, or file path) to a graph node. */
export function resolveArchitectureNode(
  moduleRef: string,
  nodes: readonly ArchitectureNode[],
): ArchitectureNode | undefined {
  const normalized = moduleRef.trim().toLowerCase();
  if (!normalized) return undefined;

  return (
    nodes.find((n) => n.id.toLowerCase() === normalized) ??
    nodes.find((n) => n.label.toLowerCase() === normalized) ??
    nodes.find((n) => n.files.some((f) => f.toLowerCase() === normalized)) ??
    nodes.find(
      (n) =>
        n.label.toLowerCase().includes(normalized) ||
        normalized.includes(n.label.toLowerCase()) ||
        n.id.toLowerCase().includes(normalized),
    )
  );
}
