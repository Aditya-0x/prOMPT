import type {
  ArchitectureMap,
  ArchitectureNode,
  Citation,
  Layer,
  PrAnalysis,
  PrDiff,
  RepoMetadata,
} from "@repo-lens/shared";
import { LAYER_ORDER, LAYER_THEMES } from "./layerPalette.js";

function sanitizeMermaidId(rawId: string, used: Set<string>): string {
  const base = `n_${rawId.replace(/[^A-Za-z0-9_]/g, "_") || "node"}`;
  let candidate = base;
  let suffix = 1;
  while (used.has(candidate)) {
    candidate = `${base}_${suffix++}`;
  }
  used.add(candidate);
  return candidate;
}

function escapeMermaidText(text: string): string {
  return text.replace(/"/g, "'").replace(/[\r\n]+/g, " ").trim();
}

function formatCitation(citation: Citation): string {
  const span =
    citation.endLine > citation.startLine
      ? `${citation.startLine}-${citation.endLine}`
      : `${citation.startLine}`;
  const sym = citation.symbol ? ` (${citation.symbol})` : "";
  return `\`${citation.filePath}:${span}\`${sym} — ${citation.reason}`;
}

/** Generate a valid Mermaid flowchart grouped by architectural layer subgraphs. */
export function generateMermaidFlowchart(architectureMap: ArchitectureMap): string {
  const lines: string[] = ["flowchart TD"];
  const usedIds = new Set<string>();
  const mermaidIdByNodeId = new Map<string, string>();

  const nodesByLayer = new Map<Layer, ArchitectureNode[]>();
  for (const layer of LAYER_ORDER) {
    nodesByLayer.set(layer, []);
  }
  for (const node of architectureMap.nodes) {
    mermaidIdByNodeId.set(node.id, sanitizeMermaidId(node.id, usedIds));
    nodesByLayer.get(node.layer)?.push(node);
  }

  for (const layer of LAYER_ORDER) {
    const layerNodes = nodesByLayer.get(layer) ?? [];
    if (layerNodes.length === 0) continue;

    lines.push(`  subgraph layer_${layer}["${LAYER_THEMES[layer].label}"]`);
    for (const node of layerNodes) {
      const mId = mermaidIdByNodeId.get(node.id) ?? node.id;
      const fileLabel = `${node.files.length} ${node.files.length === 1 ? "file" : "files"}`;
      const label = escapeMermaidText(`${node.label} (${fileLabel})`);
      lines.push(`    ${mId}["${label}"]`);
    }
    lines.push("  end");
  }

  for (const edge of architectureMap.edges) {
    const src = mermaidIdByNodeId.get(edge.source);
    const tgt = mermaidIdByNodeId.get(edge.target);
    if (!src || !tgt) continue;
    const rel = escapeMermaidText(edge.relationship);
    lines.push(`  ${src} -->|"${rel}"| ${tgt}`);
  }

  return `${lines.join("\n")}\n`;
}

export interface OnboardingGuideInput {
  repo: RepoMetadata;
  pr?: PrDiff;
  architectureMap: ArchitectureMap;
  prAnalysis?: PrAnalysis | null;
}

/** Generate a Markdown ONBOARDING.md guide grounded in verified architecture & PR data. */
export function generateOnboardingMarkdown({
  repo,
  pr,
  architectureMap,
  prAnalysis,
}: OnboardingGuideInput): string {
  const sections: string[] = [];

  sections.push(`# ${repo.owner}/${repo.repo} — Architecture & Onboarding Guide`);

  const metaLines = [
    `- **Branch**: \`${repo.defaultBranch}\``,
    `- **Commit**: \`${repo.headSha.slice(0, 12)}\``,
    ...(repo.language ? [`- **Primary Language**: ${repo.language}`] : []),
    ...(pr ? [`- **Pull Request**: #${pr.prNumber} — ${pr.title}`] : []),
  ];
  sections.push(metaLines.join("\n"));

  sections.push(`## Overview\n\n${architectureMap.repoSummary}`);

  if (architectureMap.techStack.length > 0) {
    sections.push(
      `## Tech Stack\n\n${architectureMap.techStack.map((t) => `- ${t}`).join("\n")}`,
    );
  }

  if (architectureMap.entryPoints.length > 0) {
    const entries = architectureMap.entryPoints
      .filter((c) => c.verified !== false)
      .map((c) => `- ${formatCitation(c)}`);
    if (entries.length > 0) {
      sections.push(`## Entry Points\n\n${entries.join("\n")}`);
    }
  }

  const nodesById = new Map(architectureMap.nodes.map((n) => [n.id, n]));
  const moduleLines: string[] = ["## Architectural Modules"];
  for (const layer of LAYER_ORDER) {
    const layerNodes = architectureMap.nodes.filter((n) => n.layer === layer);
    if (layerNodes.length === 0) continue;
    moduleLines.push(`\n### ${LAYER_THEMES[layer].label}`);
    for (const node of layerNodes) {
      moduleLines.push(`\n#### ${node.label} (\`${node.id}\`)`);
      if (node.summary) moduleLines.push(`${node.summary}`);
      if (node.keyExports.length > 0) {
        moduleLines.push(`- **Key Exports**: ${node.keyExports.map((e) => `\`${e}\``).join(", ")}`);
      }
      if (node.files.length > 0) {
        moduleLines.push(`- **Files**: ${node.files.map((f) => `\`${f}\``).join(", ")}`);
      }
    }
  }
  sections.push(moduleLines.join("\n"));

  if (architectureMap.edges.length > 0) {
    const edgeRows = architectureMap.edges
      .filter((e) => nodesById.has(e.source) && nodesById.has(e.target))
      .map((e) => {
        const src = nodesById.get(e.source)?.label ?? e.source;
        const tgt = nodesById.get(e.target)?.label ?? e.target;
        const flow = e.dataFlow.replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
        return `| ${src} | ${e.relationship} | ${tgt} | ${flow} |`;
      });
    if (edgeRows.length > 0) {
      sections.push(
        [
          "## Module Dependencies",
          "",
          "| Source | Relationship | Target | Data Flow |",
          "| :--- | :--- | :--- | :--- |",
          ...edgeRows,
        ].join("\n"),
      );
    }
  }

  if (prAnalysis) {
    const prSection: string[] = [
      `## PR #${prAnalysis.prNumber} Blast-Radius & Walkthrough`,
      "",
      `- **Title**: ${prAnalysis.title}`,
      `- **Blast Radius**: ${prAnalysis.blastRadius.toUpperCase()}`,
      `- **Affected Modules**: ${prAnalysis.affectedNodeIds.map((id) => `\`${nodesById.get(id)?.label ?? id}\``).join(", ")}`,
      "",
      `### Summary\n\n${prAnalysis.summary}`,
      "",
      `### Architectural Impact\n\n${prAnalysis.architecturalImpact}`,
    ];

    if (prAnalysis.changedFiles.length > 0) {
      prSection.push(
        "",
        "### Changed Files",
        "",
        ...prAnalysis.changedFiles.map((f) => `- \`${f}\``),
      );
    }

    if (prAnalysis.walkthroughSteps.length > 0) {
      prSection.push("", "### Guided Reviewer Walkthrough", "");
      prAnalysis.walkthroughSteps.forEach((step, idx) => {
        prSection.push(
          `${idx + 1}. **${step.title}** — ${step.explanation} (${formatCitation(step.citation)})`,
        );
      });
    }

    sections.push(prSection.join("\n"));
  }

  return `${sections.join("\n\n")}\n`;
}

/** Trigger a client-side file download for generated export artifacts. */
export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = "text/plain;charset=utf-8",
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
