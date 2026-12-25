import {
  PrAnalysisSchema,
  type ArchitectureNode,
  type PrAnalysis,
  type UsageMetrics,
} from "../shared/schemas.js";
import { badRequest, upstream } from "./httpError.js";
import { verifyCitations } from "./citationVerifier.js";
import type { GeminiClient } from "./geminiClient.js";
import type { Session } from "../store/sessionStore.js";

/** Format the PR unified diff block to append after the cached corpus prefix. */
export function formatPrDiff(session: Session): string {
  const { pr } = session;
  if (!pr) throw badRequest("No PR data in session");

  const header = `=== PR DIFF (PR #${pr.prNumber}: ${pr.title}) ===`;
  const fileDiffs = Object.entries(pr.diffs)
    .map(([filePath, diff]) => `--- ${filePath} ---\n${diff}`)
    .join("\n\n");

  return `${header}\n\n${fileDiffs}`;
}

function formatArchitectureNodesContext(nodes: readonly ArchitectureNode[]): string {
  if (nodes.length === 0) return "";
  const lines = nodes.map(
    (node) => `- ${node.id} (${node.label}, layer=${node.layer}): files=[${node.files.join(", ")}]`,
  );
  return `\n=== GENERATED ARCHITECTURE MODULES ===\n${lines.join("\n")}\n`;
}

/**
 * Reconcile Gemini-reported node references with actual ArchitectureMap node IDs
 * and deterministically include any node owning a PR-changed file.
 */
export function reconcileAffectedNodeIds(
  reportedIds: readonly string[],
  changedFiles: readonly string[],
  nodes: readonly ArchitectureNode[],
): string[] {
  if (nodes.length === 0) {
    return [...new Set(reportedIds.filter((id) => id.trim().length > 0))];
  }

  const byIdLower = new Map(nodes.map((n) => [n.id.toLowerCase(), n.id]));
  const byLabelLower = new Map(nodes.map((n) => [n.label.toLowerCase(), n.id]));
  const changedLower = new Set(changedFiles.map((f) => f.toLowerCase()));

  const resolved = new Set<string>();

  // Deterministic mapping: any module owning a changed file is affected.
  for (const node of nodes) {
    if (node.files.some((f) => changedLower.has(f.toLowerCase()))) {
      resolved.add(node.id);
    }
  }

  // Also keep downstream/indirect affected modules reported by Gemini.
  for (const raw of reportedIds) {
    const key = raw.trim().toLowerCase();
    if (!key || key === "unknown") continue;
    const matched = byIdLower.get(key) ?? byLabelLower.get(key);
    if (matched) {
      resolved.add(matched);
    }
  }

  if (resolved.size === 0) {
    return [...new Set(reportedIds.filter((id) => id.trim().length > 0))];
  }
  return [...resolved];
}

export async function analyzePullRequest(
  session: Session,
  client: GeminiClient,
): Promise<{ analysis: PrAnalysis; usage: UsageMetrics }> {
  if (!session.pr) {
    throw badRequest("No PR data in session");
  }

  const prDiffBlock = formatPrDiff(session);
  const archNodes = session.architectureMap?.nodes ?? [];
  const archContext = formatArchitectureNodesContext(archNodes);

  const prompt = `${prDiffBlock}
${archContext}
Based on the codebase corpus above and the PR diff appended above, analyze this pull request.

Return JSON with:
- prNumber: ${session.pr.prNumber}
- title: the PR title as given
- summary: 2–3 sentence plain-English summary of what the PR does and why
- changedFiles: list of files touched by the PR (from the diff header)
- affectedNodeIds: list of architecture node IDs whose responsibilities or downstream contracts are touched
  (use exact node IDs from GENERATED ARCHITECTURE MODULES above when available; use "unknown" only if no map exists)
- blastRadius: "low" | "medium" | "high" — assess based on how many layers and
  cross-module contracts are affected
- architecturalImpact: 2–4 sentences explaining which layers are touched, what
  interfaces or contracts change, and what a reviewer must understand first
- walkthroughSteps: ordered reviewer walkthrough (each with title, explanation,
  and one citation from the corpus proving the step)`;

  const { json, usage } = await client.generateStructured({
    session,
    userTurn: prompt,
    schema: PrAnalysisSchema,
  });

  const parsed = PrAnalysisSchema.safeParse(json);
  if (!parsed.success) {
    throw upstream(`Gemini returned an invalid PR analysis: ${parsed.error.message}`);
  }

  const analysis = parsed.data;
  const changedFiles =
    analysis.changedFiles.length > 0 ? analysis.changedFiles : session.pr.changedFiles;
  const affectedNodeIds = reconcileAffectedNodeIds(
    analysis.affectedNodeIds,
    [...new Set([...session.pr.changedFiles, ...changedFiles])],
    archNodes,
  );
  const verifiedSteps = analysis.walkthroughSteps.map((step) => ({
    ...step,
    citation: verifyCitations([step.citation], session.filesByPath)[0] ?? step.citation,
  }));

  return {
    analysis: {
      ...analysis,
      changedFiles,
      affectedNodeIds,
      walkthroughSteps: verifiedSteps,
    },
    usage,
  };
}
