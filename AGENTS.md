# RepoLens — Antigravity Workspace Instructions

RepoLens is a Live Codebase & PR Onboarding Agent powered by the Google Gemini API long context window. This file bridges Kiro's steering specifications into Antigravity for continuing work from Phases 0–4 into Phase 5+.

## Steering References

Always follow the project specifications defined in Kiro's steering documents:

- @[Product Spec](.kiro/steering/product.md)
- @[Tech Stack](.kiro/steering/tech.md)
- @[Verification Gates](.kiro/steering/verification.md)

---

## Core Architectural Rules (Bridged from `.kiro/steering/`)

1. **Workspace Boundaries & Strict TypeScript**
   - Monorepo uses npm workspaces: `packages/shared`, `apps/api`, `apps/web`.
   - Cross-workspace imports **must** flow through `@repo-lens/shared` (`packages/shared`); `apps/web` and `apps/api` must never import from each other.
   - `strict: true` everywhere (`tsconfig.base.json`), zero `any` types (`unknown` + narrowing or Zod inference), and zero dead code.
   - Validate all external inputs and API payloads with Zod schemas from `@repo-lens/shared`.

2. **Gemini Context Caching & Citation Integrity**
   - Always use the official `@google/genai` SDK (`apps/api/src/services/geminiClient.ts`), configured via `GEMINI_API_KEY` and `GEMINI_MODEL` (defaults to `gemini-2.5-pro`).
   - Request ordering must preserve implicit context caching: static `systemInstruction` + deterministic sorted codebase corpus first, dynamic user turn last.
   - All `filePath:startLine-endLine` citations must be verified against the ingested repository index (`apps/api/src/services/citationVerifier.ts`) and unverified citations (`verified === false`) must never be surfaced to the user.

3. **Read-Only Public GitHub Scope & Secrets**
   - Only public GitHub repositories and pull requests are supported; RepoLens never modifies or pushes to analyzed repositories.
   - Secrets belong strictly in `.env` (gitignored); keep `.env.example` committed and up to date.

4. **Verification Gate**
   - Run `npm run typecheck` across all workspaces (`packages/shared`, `apps/api`, `apps/web`) and `npm test` (single-run Vitest across all workspaces) before concluding any phase or task.

---

## Current Codebase Inventory (Phases 0–4)

### 1. Shared Zod Schemas (`packages/shared`)
- `packages/shared/src/schemas.ts` — Canonical Zod contracts and inferred TypeScript types shared by `apps/api` and `apps/web`:
  - Ingestion & corpus: `IngestRequestSchema`, `IngestStatsSchema`, `IngestResponseSchema`, `RepoFileSchema`, `RepoMetadataSchema`, `PrDiffSchema`, `FileContentResponseSchema`
  - Architecture map: `LayerSchema`, `ArchitectureNodeSchema`, `ArchitectureEdgeSchema`, `ArchitectureMapSchema`, `ArchitectureResponseSchema`
  - Connection explorer: `ConnectionStepSchema`, `ConnectionExplanationSchema`, `ConnectionsRequestSchema`, `ConnectionsResponseSchema`
  - Implementation Q&A (backend ready for Phase 5): `ImplementationStepSchema`, `ImplementQueryResponseSchema`, `ConversationTurnSchema`, `AskRequestSchema`, `AskResponseSchema`
  - PR onboarding mode (backend ready for Phase 5): `WalkthroughStepSchema`, `PrAnalysisSchema`, `PrAnalysisResponseSchema`
  - Citations, usage & health: `CitationSchema`, `UsageMetricsSchema`, `HealthResponseSchema`
- `packages/shared/src/index.ts` — Re-exports all schemas and types from `./schemas.js`.
- `packages/shared/src/schemas.test.ts` — Schema validation tests.

### 2. Express Routes & Backend (`apps/api`)
- `apps/api/src/index.ts` — Server entrypoint reading port via `resolvePort(process.env)`.
- `apps/api/src/app.ts` — Express app wiring (`createApp()`), JSON body parsing, route mounts, and error middleware:
  - `apps/api/src/routes/health.ts` — `GET /api/health` returning validated `HealthResponse`.
  - `apps/api/src/routes/ingest.ts` — `POST /api/ingest` validating `IngestRequestSchema`, parsing repo/PR URLs, compiling the deterministic corpus, and creating a session in `sessionStore`.
  - `apps/api/src/routes/sessions.ts` — `GET /api/sessions/:sessionId/file?path=...` serving normalized, path-traversal-protected file contents (`FileContentResponse`).
  - `apps/api/src/routes/analysis.ts` — AI analysis endpoints mounted under `/api/sessions`:
    - `POST /api/sessions/:sessionId/architecture` -> `generateArchitectureMap`
    - `POST /api/sessions/:sessionId/connections` -> `explainModuleConnection`
    - `POST /api/sessions/:sessionId/ask` -> `answerImplementationQuery`
    - `POST /api/sessions/:sessionId/pr-analysis` -> `analyzePullRequest`
- Supporting backend modules:
  - `apps/api/src/middleware/errorHandler.ts` — Maps Zod validation errors (400) and `HttpError` instances to JSON error responses.
  - `apps/api/src/store/sessionStore.ts` — In-memory TTL `SessionStore` holding ingested metadata, `filesByPath`, `corpus`, `pr`, and cached `architectureMap`.
  - `apps/api/src/corpus/` (`fileFilter.ts`, `lineStamp.ts`, `corpusCompiler.ts`) — `.gitignore`-aware filtering, `L####:` line stamping, and token-budgeted deterministic corpus compilation.
  - `apps/api/src/services/` (`githubUrlParser.ts`, `githubClient.ts`, `prFetcher.ts`, `repoIngester.ts`, `geminiClient.ts`, `citationVerifier.ts`, `architectureAnalyzer.ts`, `connectionExplorer.ts`, `implementationQA.ts`, `prAnalyzer.ts`, `httpError.ts`).

### 3. Architecture Map Components & State Management (`apps/web`)
- **Top-level State & Orchestration**:
  - `apps/web/src/App.tsx` — Owns React state and `AbortController` lifecycles for API health (`health`), ingestion/analysis phase (`phase`), active `ingestData`, `architectureMap`, latest Gemini `usage` metrics, `inspector` selection (`closed` / `node` / `connection`), in-memory `connectionCache` and `fileCache`, `codeTarget` modal state, and mock preview mode (`isMockMode`).
  - `apps/web/src/main.tsx` — React 19 root mount.
  - `apps/web/src/index.css` — Tailwind CSS v4, `@xyflow/react/dist/style.css`, dark theme styles, and animated edge stroke keyframes.
- **UI Components (`apps/web/src/components/`)**:
  - `apps/web/src/components/RepoInputHeader.tsx` — Repo/PR URL input with Zod validation, demo preset buttons, sample map loader, live file/line/1M-token context window bar, Gemini cache hit rate badge, and API health pill.
  - `apps/web/src/components/ArchitectureCanvas.tsx` — `@xyflow/react` + `dagre` canvas with Top-Down/Left-Right layout toggle, layer filter chips, node/file/export search, hover neighbor highlighting/dimming, `MiniMap`, `Controls`, `Fit View`, and **Explain Connection** trigger.
  - `apps/web/src/components/ModuleNode.tsx` — Layer-color-coded custom React Flow node card showing layer pill, optional PR changed-file count, file count badge, title, and 1-line summary.
  - `apps/web/src/components/RelationshipEdge.tsx` — Custom animated Bezier edge with `EdgeLabelRenderer` clickable relationship pill (`HTTP API`, `imports`, `DB query`, `event`, etc.) wired via `EdgeSelectContext`.
  - `apps/web/src/components/InspectorDrawer.tsx` — Right-hand drawer handling both **Node Inspection** (summary, key exports, incoming/outgoing modules, clickable files) and **Connection Deep-Dive** (pair selector, direction swap, focus question, cross-boundary imports, execution trace steps, and verified clickable `file:line` citations).
  - `apps/web/src/components/CodeViewerModal.tsx` — Syntax-highlighted modal viewer aligned to 1-based line numbers with cited span highlighting and auto-scroll.
- **Client Utilities (`apps/web/src/lib/`)**:
  - `apps/web/src/lib/api.ts` — Zod-validated `fetch` wrappers (`fetchHealth`, `ingestRepository`, `generateArchitecture`, `explainConnection`, `fetchSessionFile`).
  - `apps/web/src/lib/graphLayout.ts` — `dagre` layout engine (`layoutArchitectureGraph`), adjacency lookup (`buildDependencyLookup`), and search matching (`matchesNodeSearch`).
  - `apps/web/src/lib/layerPalette.ts` — Color tokens per `Layer` and relationship classification (`getRelationshipTheme`).
  - `apps/web/src/lib/highlighter.ts` — Lazy Shiki highlighter (`shiki/core` + `createJavaScriptRegexEngine`) with plaintext fallback.
  - `apps/web/src/lib/mockWorkspace.ts` — Schema-validated sample workspace bundle (`MOCK_WORKSPACE_DATA`, `buildMockConnectionFallback`).
