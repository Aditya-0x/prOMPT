import { z } from "zod";

/** Reference to an exact span of source code in the ingested repository. */
export const CitationSchema = z
  .object({
    filePath: z.string().min(1),
    startLine: z.number().int().min(1),
    endLine: z.number().int().min(1),
    symbol: z.string().optional(),
    reason: z.string().min(1),
    verified: z.boolean().optional(),
  })
  .refine((c) => c.endLine >= c.startLine, {
    message: "endLine must be greater than or equal to startLine",
  });
export type Citation = z.infer<typeof CitationSchema>;

const GITHUB_URL_RE =
  /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/pull\/\d+)?\/?$/;

/** Request to ingest a public GitHub repository or pull request. */
export const IngestRequestSchema = z.object({
  url: z
    .string()
    .regex(GITHUB_URL_RE, "url must be a public GitHub repo URL (https://github.com/owner/repo) or PR URL (https://github.com/owner/repo/pull/123)"),
  branch: z.string().min(1).optional(),
  subpath: z.string().min(1).optional(),
  maxTokens: z.number().int().positive().optional(),
});
export type IngestRequest = z.infer<typeof IngestRequestSchema>;

/** One file of the ingested corpus, with deterministic line-numbered content. */
export const RepoFileSchema = z.object({
  path: z.string().min(1),
  language: z.string().min(1),
  lineCount: z.number().int().min(0),
  charCount: z.number().int().min(0),
  estimatedTokens: z.number().int().min(0),
  content: z.string(),
});
export type RepoFile = z.infer<typeof RepoFileSchema>;

/** Architecture layers of the interactive map. */
export const LayerSchema = z.enum([
  "frontend",
  "backend",
  "data",
  "infra",
  "shared",
  "external",
]);
export type Layer = z.infer<typeof LayerSchema>;

/** A node of the interactive architecture map (a module, package, or component). */
export const ArchitectureNodeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  layer: LayerSchema,
  summary: z.string(),
  files: z.array(z.string()),
  keyExports: z.array(z.string()),
});
export type ArchitectureNode = z.infer<typeof ArchitectureNodeSchema>;

/** A dependency edge between two architecture nodes. */
export const ArchitectureEdgeSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  relationship: z.string().min(1),
  dataFlow: z.string(),
  evidence: z.array(CitationSchema),
});
export type ArchitectureEdge = z.infer<typeof ArchitectureEdgeSchema>;

/** The full architecture map of an ingested repository. */
export const ArchitectureMapSchema = z.object({
  repoSummary: z.string(),
  techStack: z.array(z.string()),
  entryPoints: z.array(CitationSchema),
  nodes: z.array(ArchitectureNodeSchema),
  edges: z.array(ArchitectureEdgeSchema),
});
export type ArchitectureMap = z.infer<typeof ArchitectureMapSchema>;

/** One implementation step of the "where do I implement feature X?" answer. */
export const ImplementationStepSchema = z.object({
  stepNumber: z.number().int().min(1),
  title: z.string().min(1),
  description: z.string(),
  targetCitations: z.array(CitationSchema),
});
export type ImplementationStep = z.infer<typeof ImplementationStepSchema>;

/** Answer to "Where do I implement feature X?" with verified citations. */
export const ImplementQueryResponseSchema = z.object({
  directAnswer: z.string().min(1),
  affectedModules: z.array(z.string()),
  implementationSteps: z.array(ImplementationStepSchema),
  edgeCases: z.array(z.string()),
});
export type ImplementQueryResponse = z.infer<typeof ImplementQueryResponseSchema>;

/** One walkthrough step of PR onboarding mode. */
export const WalkthroughStepSchema = z.object({
  title: z.string().min(1),
  explanation: z.string(),
  citation: CitationSchema,
});
export type WalkthroughStep = z.infer<typeof WalkthroughStepSchema>;

/** PR blast radius and architectural impact analysis. */
export const PrAnalysisSchema = z.object({
  prNumber: z.number().int().min(1),
  title: z.string().min(1),
  summary: z.string(),
  changedFiles: z.array(z.string()),
  affectedNodeIds: z.array(z.string()),
  blastRadius: z.enum(["low", "medium", "high"]),
  architecturalImpact: z.string(),
  walkthroughSteps: z.array(WalkthroughStepSchema),
});
export type PrAnalysis = z.infer<typeof PrAnalysisSchema>;

/** Health payload returned by GET /api/health. */
export const HealthResponseSchema = z.object({
  status: z.literal("ok"),
  version: z.string().min(1),
  timestamp: z.string().datetime(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
// ─── Phase 2 additions ───────────────────────────────────────────────────────

/** Metadata about a fetched GitHub repository. */
export const RepoMetadataSchema = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  defaultBranch: z.string().min(1),
  description: z.string().nullable(),
  language: z.string().nullable(),
  stars: z.number().int().min(0),
  forks: z.number().int().min(0),
  pushedAt: z.string(),
  headSha: z.string().min(1),
});
export type RepoMetadata = z.infer<typeof RepoMetadataSchema>;

/** Unified diff data fetched for a pull request. */
export const PrDiffSchema = z.object({
  prNumber: z.number().int().min(1),
  title: z.string(),
  headSha: z.string().min(1),
  baseSha: z.string().min(1),
  changedFiles: z.array(z.string()),
  diffs: z.record(z.string()),
});
export type PrDiff = z.infer<typeof PrDiffSchema>;

/** Ingestion stats returned with the POST /api/ingest response. */
export const IngestStatsSchema = z.object({
  fileCount: z.number().int().min(0),
  totalLines: z.number().int().min(0),
  estimatedTokens: z.number().int().min(0),
  skippedCount: z.number().int().min(0),
});
export type IngestStats = z.infer<typeof IngestStatsSchema>;

/** Full response body for POST /api/ingest. */
export const IngestResponseSchema = z.object({
  sessionId: z.string().min(1),
  repo: RepoMetadataSchema,
  pr: PrDiffSchema.optional(),
  stats: IngestStatsSchema,
  fileTree: z.array(z.string()),
  skippedFiles: z.array(z.string()).optional(),
});
export type IngestResponse = z.infer<typeof IngestResponseSchema>;

/** Real-time progress stages emitted during repository ingestion + mapping. */
export const IngestProgressStageSchema = z.enum([
  "fetching_metadata",
  "downloading_tarball",
  "filtering_files",
  "building_architecture",
]);
export type IngestProgressStage = z.infer<typeof IngestProgressStageSchema>;

/** Payload emitted for SSE `stage` events from POST /api/ingest/stream. */
export const IngestSseStageEventSchema = z.object({
  stage: IngestProgressStageSchema,
  label: z.string().min(1),
});
export type IngestSseStageEvent = z.infer<typeof IngestSseStageEventSchema>;

/** Payload emitted for SSE `error` events from POST /api/ingest/stream. */
export const IngestSseErrorEventSchema = z.object({
  status: z.number().int().min(400),
  error: z.string().min(1),
});
export type IngestSseErrorEvent = z.infer<typeof IngestSseErrorEventSchema>;

/** Response body for GET /api/sessions/:id/file. */
export const FileContentResponseSchema = z.object({
  content: z.string(),
  lineCount: z.number().int().min(0),
});
export type FileContentResponse = z.infer<typeof FileContentResponseSchema>;

/** Response body for GET /api/sessions/:id/pr-diff. */
export const PrDiffFileResponseSchema = z.object({
  path: z.string().min(1),
  diff: z.string(),
});
export type PrDiffFileResponse = z.infer<typeof PrDiffFileResponseSchema>;
// ─── Phase 3 additions ───────────────────────────────────────────────────────

/** One step in a module-to-module connection explanation. */
export const ConnectionStepSchema = z.object({
  description: z.string().min(1),
  citations: z.array(CitationSchema),
});
export type ConnectionStep = z.infer<typeof ConnectionStepSchema>;

/** Full explanation of how two architecture nodes interact. */
export const ConnectionExplanationSchema = z.object({
  sourceNodeId: z.string().min(1),
  targetNodeId: z.string().min(1),
  question: z.string().optional(),
  explanation: z.string().min(1),
  steps: z.array(ConnectionStepSchema),
  directImports: z.array(z.string()),
});
export type ConnectionExplanation = z.infer<typeof ConnectionExplanationSchema>;

/** One turn in a multi-turn conversation. */
export const ConversationTurnSchema = z.object({
  role: z.enum(["user", "model"]),
  text: z.string(),
});
export type ConversationTurn = z.infer<typeof ConversationTurnSchema>;

/** Token usage reported by Gemini on each response. */
export const UsageMetricsSchema = z.object({
  promptTokenCount: z.number().int().min(0),
  cachedContentTokenCount: z.number().int().min(0),
  candidatesTokenCount: z.number().int().min(0),
});
export type UsageMetrics = z.infer<typeof UsageMetricsSchema>;

/** POST /api/sessions/:id/architecture response. */
export const ArchitectureResponseSchema = z.object({
  architectureMap: ArchitectureMapSchema,
  usage: UsageMetricsSchema,
});
export type ArchitectureResponse = z.infer<typeof ArchitectureResponseSchema>;

/** POST /api/sessions/:id/connections response. */
export const ConnectionsResponseSchema = z.object({
  connection: ConnectionExplanationSchema,
  usage: UsageMetricsSchema,
});
export type ConnectionsResponse = z.infer<typeof ConnectionsResponseSchema>;

/** POST /api/sessions/:id/ask response. */
export const AskResponseSchema = z.object({
  answer: ImplementQueryResponseSchema,
  usage: UsageMetricsSchema,
});
export type AskResponse = z.infer<typeof AskResponseSchema>;

/** POST /api/sessions/:id/pr-analysis response. */
export const PrAnalysisResponseSchema = z.object({
  analysis: PrAnalysisSchema,
  usage: UsageMetricsSchema,
});
export type PrAnalysisResponse = z.infer<typeof PrAnalysisResponseSchema>;

/** Request body for POST /api/sessions/:id/connections. */
export const ConnectionsRequestSchema = z.object({
  sourceNodeId: z.string().min(1),
  targetNodeId: z.string().min(1),
  question: z.string().optional(),
});
export type ConnectionsRequest = z.infer<typeof ConnectionsRequestSchema>;

/** Request body for POST /api/sessions/:id/ask. */
export const AskRequestSchema = z.object({
  query: z.string().min(1),
  history: z.array(ConversationTurnSchema).optional(),
});
export type AskRequest = z.infer<typeof AskRequestSchema>;