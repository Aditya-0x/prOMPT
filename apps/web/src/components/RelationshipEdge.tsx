import { createContext, memo, useContext } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type EdgeProps,
} from "@xyflow/react";
import type { ArchitectureEdge } from "@repo-lens/shared";
import { getRelationshipTheme } from "../lib/layerPalette.js";
import type { RelationshipFlowEdge } from "../lib/graphLayout.js";

export const EdgeSelectContext = createContext<((edge: ArchitectureEdge) => void) | null>(
  null,
);

function RelationshipEdgeComponent({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  data,
}: EdgeProps<RelationshipFlowEdge>) {
  const onSelectEdge = useContext(EdgeSelectContext);

  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const edge = data?.edge;
  const highlightState = data?.highlightState ?? "default";
  const isSelected = data?.isSelected ?? false;
  const relationship = edge?.relationship ?? "imports";
  const theme = getRelationshipTheme(relationship);

  const isDimmed = highlightState === "dimmed";
  const isHighlighted = highlightState === "active" || isSelected;

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        interactionWidth={24}
        className="repolens-animated-edge"
        style={{
          stroke: isSelected ? "#f4f4f5" : theme.strokeHex,
          strokeWidth: isHighlighted ? 2.25 : 1.5,
          opacity: isDimmed ? 0.14 : isHighlighted ? 1 : 0.72,
          transition: "opacity 150ms ease, stroke-width 150ms ease",
        }}
      />
      <EdgeLabelRenderer>
        <button
          type="button"
          data-testid={`edge-label-${id}`}
          onClick={(e) => {
            e.stopPropagation();
            if (edge && onSelectEdge) {
              onSelectEdge(edge);
            }
          }}
          title={edge?.dataFlow ?? relationship}
          style={{
            position: "absolute",
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
            pointerEvents: "all",
          }}
          className={`nodrag nopan cursor-pointer rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium tracking-tight shadow-sm transition-all ${
            isHighlighted ? theme.activePillClass : theme.pillClass
          } ${isDimmed ? "opacity-15" : "opacity-95 hover:scale-105 hover:opacity-100"}`}
        >
          {relationship}
        </button>
      </EdgeLabelRenderer>
    </>
  );
}

export const RelationshipEdge = memo(RelationshipEdgeComponent);
