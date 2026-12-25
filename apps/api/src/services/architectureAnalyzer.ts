import {
  ArchitectureMapSchema,
  type ArchitectureMap,
  type UsageMetrics,
} from "../shared/schemas.js";
import { upstream } from "./httpError.js";
import { verifyCitations } from "./citationVerifier.js";
import { sessionStore } from "../store/sessionStore.js";
import type { GeminiClient } from "./geminiClient.js";
import type { Session } from "../store/sessionStore.js";

const ARCHITECTURE_PROMPT = `Analyze the entire codebase corpus above and produce a JSON
architecture map conforming EXACTLY to the requested schema.

Requirements:
- Group every file into 6–18 logical architectural modules based on responsibility.
- For each node: id (kebab-case slug), label (human-readable name), layer
  (frontend|backend|data|infra|shared|external), summary (1–2 sentences),
  files (all corpus paths in this module), keyExports (top exported names).
- For each edge: id, source (node id), target (node id), relationship (import/calls/extends/etc.),
  dataFlow description, evidence (1–3 file:line citations proving the dependency).
- entryPoints: 2–5 citations for the main process entry points.
- techStack: list of library/framework names inferred from corpus files.
- repoSummary: 2–3 sentence overview of the entire codebase purpose.
- ALL citation filePaths must be exact paths from the corpus. ALL line numbers
  must reference actual L-numbered lines in the corpus.`;

export async function generateArchitectureMap(
  session: Session,
  client: GeminiClient,
): Promise<{ architectureMap: ArchitectureMap; usage: UsageMetrics }> {
  const { json, usage } = await client.generateStructured({
    session,
    userTurn: ARCHITECTURE_PROMPT,
    schema: ArchitectureMapSchema,
  });

  const parsed = ArchitectureMapSchema.safeParse(json);
  if (!parsed.success) {
    throw upstream(`Gemini returned an invalid architecture map: ${parsed.error.message}`);
  }

  const map = parsed.data;

  // Verify all citations against the corpus index.
  const verifiedEntryPoints = verifyCitations(map.entryPoints, session.filesByPath);
  const verifiedEdges = map.edges.map((edge) => ({
    ...edge,
    evidence: verifyCitations(edge.evidence, session.filesByPath),
  }));

  const verifiedMap: ArchitectureMap = {
    ...map,
    entryPoints: verifiedEntryPoints,
    edges: verifiedEdges,
  };

  // Cache in the session for use by PR analyzer and connection explorer.
  const stored = await sessionStore.setArchitectureMapAsync(session.sessionId, verifiedMap);
  if (!stored) {
    throw upstream("Failed to store architecture map — session expired");
  }

  return { architectureMap: verifiedMap, usage };
}