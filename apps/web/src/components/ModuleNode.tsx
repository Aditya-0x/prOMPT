import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { FileCode2, GitCommitHorizontal } from "lucide-react";
import { BLAST_RADIUS_THEMES, LAYER_THEMES } from "../lib/layerPalette.js";
import type { ModuleFlowNode } from "../lib/graphLayout.js";

function ModuleNodeComponent({ data }: NodeProps<ModuleFlowNode>) {
  const {
    node,
    direction,
    highlightState,
    isSelected,
    isFocused,
    prTouchedCount,
    blastRadius,
  } = data;
  const theme = LAYER_THEMES[node.layer];
  const blastTheme = blastRadius ? BLAST_RADIUS_THEMES[blastRadius] : null;

  const targetPos = direction === "TB" ? Position.Top : Position.Left;
  const sourcePos = direction === "TB" ? Position.Bottom : Position.Right;

  const isDimmed = highlightState === "dimmed";
  const isActive = highlightState === "active";
  const isNeighbor = highlightState === "neighbor";

  return (
    <div
      data-testid={`module-node-${node.id}`}
      data-layer={node.layer}
      data-highlight={highlightState}
      data-focused={isFocused ? "true" : "false"}
      data-blast={blastRadius ?? "none"}
      className={`group relative w-[280px] rounded-lg border bg-zinc-950/95 px-3.5 py-3 text-left transition-all duration-150 ${
        isFocused
          ? "repolens-node-pulse border-sky-300 ring-2 ring-sky-400/80"
          : blastTheme && !isDimmed
            ? blastTheme.nodeRingClass
            : isSelected
              ? "border-zinc-200 ring-2 ring-sky-400/50 shadow-[0_0_24px_rgba(56,189,248,0.18)]"
              : isActive
                ? "border-zinc-300 shadow-[0_0_22px_rgba(255,255,255,0.12)]"
                : isNeighbor
                  ? "border-zinc-500 shadow-[0_0_16px_rgba(148,163,184,0.14)]"
                  : "border-zinc-800/95 hover:border-zinc-700"
      } ${isDimmed ? "opacity-25 saturate-50" : "opacity-100"}`}
    >
      {/* Top layer color indicator bar */}
      <div
        className="absolute inset-x-3 top-0 h-[2px] rounded-b-full"
        style={{ backgroundColor: theme.accentHex }}
      />

      <Handle
        type="target"
        position={targetPos}
        className="!h-2 !w-2 !border !border-zinc-900 !bg-zinc-500 transition group-hover:!bg-zinc-200"
      />

      {/* Header row: Layer pill + file count */}
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span
          className={`inline-flex items-center gap-1.5 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${theme.badgeClass}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${theme.dotClass}`} />
          {theme.label}
        </span>

        <div className="flex items-center gap-1.5">
          {prTouchedCount > 0 && (
            <span
              title={`${prTouchedCount} file(s) changed in PR`}
              className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-300"
            >
              <GitCommitHorizontal className="h-2.5 w-2.5" />
              PR ({prTouchedCount})
            </span>
          )}
          <span className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900/90 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
            <FileCode2 className="h-2.5 w-2.5 text-zinc-500" />
            {node.files.length} {node.files.length === 1 ? "file" : "files"}
          </span>
        </div>
      </div>

      {/* Title */}
      <div className="truncate text-[13px] font-semibold leading-snug text-zinc-100">
        {node.label}
      </div>

      {/* 1-line summary */}
      <p
        title={node.summary}
        className="mt-1 truncate text-[11px] leading-relaxed text-zinc-400"
      >
        {node.summary || `${node.keyExports.length} exports`}
      </p>

      <Handle
        type="source"
        position={sourcePos}
        className="!h-2 !w-2 !border !border-zinc-900 !bg-zinc-500 transition group-hover:!bg-zinc-200"
      />
    </div>
  );
}

export const ModuleNode = memo(ModuleNodeComponent);
