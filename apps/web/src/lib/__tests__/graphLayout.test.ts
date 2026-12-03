import { describe, expect, it } from "vitest";
import { Position } from "@xyflow/react";
import {
  ArchitectureMapSchema,
  AskResponseSchema,
  ConnectionExplanationSchema,
  IngestResponseSchema,
  PrAnalysisSchema,
} from "@repo-lens/shared";
import {
  buildDependencyLookup,
  layoutArchitectureGraph,
  matchesNodeSearch,
  resolveArchitectureNode,
} from "../graphLayout.js";
import {
  MOCK_PR_WORKSPACE_DATA,
  MOCK_WORKSPACE_DATA,
  buildMockAskResponse,
} from "../mockWorkspace.js";
import { getRelationshipTheme } from "../layerPalette.js";

describe("MOCK_WORKSPACE_DATA contracts", () => {
  it("conforms to shared Zod schemas", () => {
    expect(IngestResponseSchema.safeParse(MOCK_WORKSPACE_DATA.ingest).success).toBe(true);
    expect(
      ArchitectureMapSchema.safeParse(MOCK_WORKSPACE_DATA.architectureMap).success,
    ).toBe(true);

    for (const conn of Object.values(MOCK_WORKSPACE_DATA.connections)) {
      expect(ConnectionExplanationSchema.safeParse(conn).success).toBe(true);
    }

    expect(
      AskResponseSchema.safeParse(buildMockAskResponse("Where do I add a new endpoint?", 0))
        .success,
    ).toBe(true);
    expect(
      AskResponseSchema.safeParse(buildMockAskResponse("Where should I add validation?", 1))
        .success,
    ).toBe(true);
    expect(IngestResponseSchema.safeParse(MOCK_PR_WORKSPACE_DATA.ingest).success).toBe(true);
    expect(PrAnalysisSchema.safeParse(MOCK_PR_WORKSPACE_DATA.prAnalysis).success).toBe(true);
  });
});

describe("layoutArchitectureGraph", () => {
  const { nodes: archNodes, edges: archEdges } = MOCK_WORKSPACE_DATA.architectureMap;

  it("positions nodes top-down when direction is TB", () => {
    const { nodes, edges } = layoutArchitectureGraph(archNodes, archEdges, {
      direction: "TB",
      selectedNodeId: null,
      selectedEdgeId: null,
      hoveredNodeId: null,
      searchMatchedIds: null,
    });

    expect(nodes).toHaveLength(archNodes.length);
    expect(edges).toHaveLength(archEdges.length);

    const ui = nodes.find((n) => n.id === "checkout-ui");
    const db = nodes.find((n) => n.id === "orders-db");
    expect(ui?.sourcePosition).toBe(Position.Bottom);
    expect(ui?.targetPosition).toBe(Position.Top);
    expect(ui && db && db.position.y > ui.position.y).toBe(true);
  });

  it("positions nodes left-right when direction is LR", () => {
    const { nodes } = layoutArchitectureGraph(archNodes, archEdges, {
      direction: "LR",
      selectedNodeId: null,
      selectedEdgeId: null,
      hoveredNodeId: null,
      searchMatchedIds: null,
    });

    const ui = nodes.find((n) => n.id === "checkout-ui");
    const db = nodes.find((n) => n.id === "orders-db");
    expect(ui?.sourcePosition).toBe(Position.Right);
    expect(ui?.targetPosition).toBe(Position.Left);
    expect(ui && db && db.position.x > ui.position.x).toBe(true);
  });

  it("skips edges targeting unknown node IDs without crashing", () => {
    const { edges } = layoutArchitectureGraph(
      archNodes,
      [
        ...archEdges,
        {
          id: "dangling-edge",
          source: "checkout-ui",
          target: "non-existent-module",
          relationship: "imports",
          dataFlow: "broken",
          evidence: [],
        },
      ],
      {
        direction: "TB",
        selectedNodeId: null,
        selectedEdgeId: null,
        hoveredNodeId: null,
        searchMatchedIds: null,
      },
    );

    expect(edges.some((e) => e.id === "dangling-edge")).toBe(false);
  });

  it("highlights hovered node, direct upstream/downstream neighbors, and dims unrelated nodes", () => {
    const { nodes, edges } = layoutArchitectureGraph(archNodes, archEdges, {
      direction: "TB",
      selectedNodeId: null,
      selectedEdgeId: null,
      hoveredNodeId: "checkout-ui",
      searchMatchedIds: null,
    });

    const byId = new Map(nodes.map((n) => [n.id, n]));
    expect(byId.get("checkout-ui")?.data.highlightState).toBe("active");
    expect(byId.get("orders-api")?.data.highlightState).toBe("neighbor");
    expect(byId.get("shared-contracts")?.data.highlightState).toBe("neighbor");
    expect(byId.get("orders-db")?.data.highlightState).toBe("dimmed");
    expect(byId.get("runtime-infra")?.data.highlightState).toBe("dimmed");

    const edgeById = new Map(edges.map((e) => [e.id, e]));
    expect(edgeById.get("edge-ui-api")?.data?.highlightState).toBe("active");
    expect(edgeById.get("edge-api-db")?.data?.highlightState).toBe("dimmed");
  });

  it("computes dependency lookup maps accurately", () => {
    const lookup = buildDependencyLookup(archNodes, archEdges);
    expect(lookup.outgoingByNode.get("checkout-ui")?.length).toBe(2);
    expect(lookup.incomingByNode.get("orders-db")?.length).toBe(2);
  });
});

describe("matchesNodeSearch and getRelationshipTheme", () => {
  it("matches by label, file path, and key export", () => {
    const apiNode = MOCK_WORKSPACE_DATA.architectureMap.nodes.find(
      (n) => n.id === "orders-api",
    );
    expect(apiNode).toBeTruthy();
    if (!apiNode) return;

    expect(matchesNodeSearch(apiNode, "Orders API")).toBe(true);
    expect(matchesNodeSearch(apiNode, "orderProcessor.ts")).toBe(true);
    expect(matchesNodeSearch(apiNode, "processOrder")).toBe(true);
    expect(matchesNodeSearch(apiNode, "postgres")).toBe(false);
  });

  it("classifies relationship badges accurately", () => {
    expect(getRelationshipTheme("HTTP API").kind).toBe("http");
    expect(getRelationshipTheme("DB query").kind).toBe("db");
    expect(getRelationshipTheme("event").kind).toBe("event");
    expect(getRelationshipTheme("imports").kind).toBe("imports");
  });

  it("resolves affectedModules references by id, label, or file path", () => {
    const nodes = MOCK_WORKSPACE_DATA.architectureMap.nodes;
    expect(resolveArchitectureNode("orders-api", nodes)?.id).toBe("orders-api");
    expect(resolveArchitectureNode("Shared Contracts", nodes)?.id).toBe("shared-contracts");
    expect(
      resolveArchitectureNode("apps/api/src/db/ordersRepo.ts", nodes)?.id,
    ).toBe("orders-db");
    expect(resolveArchitectureNode("nonexistent-module", nodes)).toBeUndefined();
  });

  it("applies blastRadius and dims unaffected nodes/edges when prImpactOnly is enabled", () => {
    const { nodes: archNodes, edges: archEdges } = MOCK_PR_WORKSPACE_DATA.architectureMap;
    const affected = new Set(MOCK_PR_WORKSPACE_DATA.prAnalysis?.affectedNodeIds ?? []);

    const { nodes, edges } = layoutArchitectureGraph(archNodes, archEdges, {
      direction: "TB",
      selectedNodeId: null,
      selectedEdgeId: null,
      hoveredNodeId: null,
      searchMatchedIds: null,
      affectedNodeIds: affected,
      prBlastRadius: "medium",
      prImpactOnly: true,
    });

    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    expect(nodeById.get("shared-contracts")?.data.blastRadius).toBe("medium");
    expect(nodeById.get("shared-contracts")?.data.highlightState).toBe("active");
    expect(nodeById.get("orders-db")?.data.blastRadius).toBeNull();
    expect(nodeById.get("orders-db")?.data.highlightState).toBe("dimmed");

    const edgeById = new Map(edges.map((e) => [e.id, e]));
    expect(edgeById.get("edge-ui-api")?.data?.highlightState).toBe("active");
    expect(edgeById.get("edge-api-db")?.data?.highlightState).toBe("dimmed");
  });
});
