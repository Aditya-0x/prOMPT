# Design Document — Phase 1: Monorepo Scaffold

## Overview

Phase 1 builds the RepoLens monorepo skeleton: an npm-workspaces root with `apps/web`, `apps/api`, and `packages/shared`; a shared Zod contracts module; a minimal Express API with a health endpoint; and a minimal Vite + React 19 + Tailwind CSS v4 web shell that pings the health endpoint. No AI, ingestion, or graph functionality is implemented in this phase.

## Architecture

Three-layer monorepo:

- **Root orchestrator** (`package.json`, `tsconfig.base.json`, `.env.example`): owns workspace wiring, unified scripts (dev / build / typecheck / test), the strict TypeScript baseline, and the environment template.
- **Contracts layer** (`packages/shared`): single source of truth for all Zod schemas and inferred types. Consumed by both apps via `workspace:*`; never depends on either app.
- **Applications layer**: `apps/api` (Express + tsx, Node 22+, NodeNext ESM) and `apps/web` (Vite + React 19 + Tailwind v4). Both validate external data with shared schemas; neither imports the other.

Data flows one way in Phase 1: the Web shell fetches `/api/health` from the API, parses the response with `HealthResponseSchema`, and renders a status badge. Cross-app types flow only through `@repo-lens/shared`.

## Components and Interfaces

### Root orchestrator
- **Workspaces**: `apps/web`, `apps/api`, `packages/shared`.
- **Scripts**: `dev` (concurrently runs both apps), `build` (all workspaces), `typecheck` (tsc --noEmit per workspace), `test` (vitest run per workspace).

### Shared contracts module (exports, all in `packages/shared/src/index.ts`)
- `CitationSchema` / `Citation` — repository code reference with line bounds.
- `IngestRequestSchema` / `IngestRequest` — GitHub repo or PR URL with optional branch and maxTokens.
- `RepoFileSchema` / `RepoFile` — corpus entry shape.
- `ArchitectureNodeSchema` / `ArchitectureNode`, `ArchitectureEdgeSchema` / `ArchitectureEdge`, `ArchitectureMapSchema` / `ArchitectureMap` — architecture map graph contract.
- `ImplementationStepSchema`, `ImplementQueryResponseSchema` / `ImplementQueryResponse` — feature-implementation Q&A contract.
- `WalkthroughStepSchema`, `PrAnalysisSchema` / `PrAnalysis` — PR onboarding contract.
- `HealthResponseSchema` / `HealthResponse` — health payload contract.

### API components
- `src/index.ts` — Express bootstrap: JSON body parsing, `/api/health` route mount, error middleware, `PORT` from env (default 4000).
- `src/routes/health.ts` — `GET /api/health`: builds the payload, validates with `HealthResponseSchema.parse`, returns 200.
- `src/middleware/errorHandler.ts` — four-arg Express error middleware: Zod errors → 400 with issues; unexpected → 500 `{ error }`; no stack traces.

### Web components
- `src/main.tsx` — React 19 root render inside `StrictMode`.
- `src/App.tsx` — health-ping state machine: `loading → ok | error`; renders a green "API online" badge or red "API offline" badge.
- `src/index.css` — `@import "tailwindcss";`.
- `vite.config.ts` — React plugin, `@tailwindcss/vite` plugin, `/api` proxy to `http://localhost:4000`.

### Interfaces between components
- **HTTP**: `GET /api/health` → `200` + `HealthResponse` JSON (contract in Data Models).
- **TypeScript**: apps import only from `@repo-lens/shared`; the shared package's `main`/`types` point at `src/index.ts` so `tsx` and Vite consume the TypeScript directly.

## Data Models

All data models are the shared Zod schemas; the canonical field-level definitions with code live in the next section ("Shared Contracts Module"). Summary of the wire shapes:

- **HealthResponse** (the only model crossing the wire in Phase 1):

```json
{
  "status": "ok",
  "version": "0.1.0",
  "timestamp": "2025-01-01T00:00:00.000Z"
}
```

- **Citation**: `{ filePath, startLine >= 1, endLine >= startLine, symbol?, reason, verified? }`.
- **IngestRequest**: `{ url (GitHub repo or PR URL), branch?, maxTokens? (positive int) }`.
- **RepoFile**: `{ path, language, lineCount, charCount, estimatedTokens, content }`.
- **ArchitectureNode/Edge/Map**: nodes carry a `layer` enum (`frontend|backend|data|infra|shared|external`); edges carry `evidence: Citation[]`; the map aggregates `repoSummary`, `techStack`, `entryPoints: Citation[]`, `nodes`, `edges`.
- **ImplementQueryResponse**: `{ directAnswer, affectedModules[], implementationSteps[{ stepNumber, title, description, targetCitations }], edgeCases[] }`.
- **PrAnalysis**: `{ prNumber, title, summary, changedFiles[], affectedNodeIds[], blastRadius (low|medium|high), architecturalImpact, walkthroughSteps[{ title, explanation, citation }] }`.

## Directory Tree

All files created in this phase:

```
kiro/                                     (workspace root)
├── package.json                          root workspaces + scripts
├── tsconfig.base.json                    shared strict TS config
├── .gitignore
├── .env.example
├── packages/
│   └── shared/
│       ├── package.json                  name: @repo-lens/shared
│       ├── tsconfig.json
│       └── src/
│           └── schemas.ts                all Zod schemas + inferred types
└── apps/
    ├── api/
    │   ├── package.json                  name: @repo-lens/api
    │   ├── tsconfig.json
    │   └── src/
    │       ├── index.ts                  Express bootstrap
    │       ├── routes/
    │       │   └── health.ts             GET /api/health
    │       └── middleware/
    │           └── errorHandler.ts        generic error handler
    └── web/
        ├── package.json                  name: @repo-lens/web
        ├── tsconfig.json
        ├── vite.config.ts
        ├── index.html
        └── src/
            ├── main.tsx                  React 19 root render
            ├── App.tsx                   health ping + status badge
            └── index.css                 Tailwind v4 @import
```

## Package Dependency Graph

```
@repo-lens/shared  (no internal deps; deps: zod)
        ▲                  ▲
        │                  │
  @repo-lens/api     @repo-lens/web
  (express, zod,     (react, react-dom, @xyflow/react,
   tsx, tar,           dagre, lucide-react, shiki,
   @google/genai)      @repo-lens/shared)
```

- `apps/web` and `apps/api` depend on `@repo-lens/shared` via the `workspace:` protocol (e.g. `"@repo-lens/shared": "workspace:*"`), so local linking works without publishing.
- `apps/web` and `apps/api` never import from each other. All cross-app contracts live in `packages/shared`.

Root `package.json` orchestrates:

```json
{
  "workspaces": ["apps/web", "apps/api", "packages/shared"],
  "scripts": {
    "dev": "concurrently \"npm run dev --workspace=apps/api\" \"npm run dev --workspace=apps/web\"",
    "build": "npm run build --workspaces --if-present",
    "typecheck": "tsc --noEmit --project packages/shared && tsc --noEmit --project apps/api && tsc --noEmit --project apps/web",
    "test": "npm test --workspaces --if-present"
  }
}
```

(A `test` script per workspace runs `vitest run` — single-run mode, never watch.)

## Root Files

### `.env.example`

```
GEMINI_API_KEY=
GEMINI_MODEL=gemini-2.5-pro
GITHUB_TOKEN=
PORT=4000
VITE_API_URL=http://localhost:4000
```

`.gitignore` excludes `node_modules/`, `dist/`, and `.env`. `.env.example` is committed.

### `tsconfig.base.json`

Strict TypeScript baseline extended by every workspace:

```json
{
  "compilerOptions": {
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "forceConsistentCasingInFileNames": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "target": "ES2022"
  }
}
```

`apps/api/tsconfig.json`:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "outDir": "dist", "types": ["node"] },
  "include": ["src"]
}
```

`packages/shared/tsconfig.json` extends the base with `"declaration": true`. `apps/web/tsconfig.json` extends the base with `"jsx": "react-jsx"`, `"moduleResolution": "bundler"`, and DOM lib. The web dev server handles module resolution; `tsc --noEmit` is used purely as the type gate.

## Shared Contracts Module (`packages/shared/src/schemas.ts`)

All schemas use `zod`. Each schema is exported alongside its inferred type:

```typescript
import { z } from "zod";

export const CitationSchema = z.object({
  filePath: z.string(),
  startLine: z.number().int().min(1),
  endLine: z.number().int().min(1),
  symbol: z.string().optional(),
  reason: z.string(),
  verified: z.boolean().optional(),
}).refine((c) => c.endLine >= c.startLine, {
  message: "endLine must be >= startLine",
});
export type Citation = z.infer<typeof CitationSchema>;

const GITHUB_URL_RE =
  /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/pull\/\d+)?\/?$/;

export const IngestRequestSchema = z.object({
  url: z.string().regex(GITHUB_URL_RE, "Must be a public GitHub repo or PR URL"),
  branch: z.string().optional(),
  maxTokens: z.number().int().positive().optional(),
});
export type IngestRequest = z.infer<typeof IngestRequestSchema>;

export const RepoFileSchema = z.object({
  path: z.string(),
  language: z.string(),
  lineCount: z.number().int().min(0),
  charCount: z.number().int().min(0),
  estimatedTokens: z.number().int().min(0),
  content: z.string(),
});
export type RepoFile = z.infer<typeof RepoFileSchema>;

export const LayerSchema = z.enum([
  "frontend", "backend", "data", "infra", "shared", "external",
]);

export const ArchitectureNodeSchema = z.object({
  id: z.string(),
  label: z.string(),
  layer: LayerSchema,
  summary: z.string(),
  files: z.array(z.string()),
  keyExports: z.array(z.string()),
});
export type ArchitectureNode = z.infer<typeof ArchitectureNodeSchema>;

export const ArchitectureEdgeSchema = z.object({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  relationship: z.string(),
  dataFlow: z.string(),
  evidence: z.array(CitationSchema),
});
export type ArchitectureEdge = z.infer<typeof ArchitectureEdgeSchema>;

export const ArchitectureMapSchema = z.object({
  repoSummary: z.string(),
  techStack: z.array(z.string()),
  entryPoints: z.array(CitationSchema),
  nodes: z.array(ArchitectureNodeSchema),
  edges: z.array(ArchitectureEdgeSchema),
});
export type ArchitectureMap = z.infer<typeof ArchitectureMapSchema>;

export const ImplementationStepSchema = z.object({
  stepNumber: z.number().int().min(1),
  title: z.string(),
  description: z.string(),
  targetCitations: z.array(CitationSchema),
});

export const ImplementQueryResponseSchema = z.object({
  directAnswer: z.string(),
  affectedModules: z.array(z.string()),
  implementationSteps: z.array(ImplementationStepSchema),
  edgeCases: z.array(z.string()),
});
export type ImplementQueryResponse = z.infer<typeof ImplementQueryResponseSchema>;

export const WalkthroughStepSchema = z.object({
  title: z.string(),
  explanation: z.string(),
  citation: CitationSchema,
});

export const PrAnalysisSchema = z.object({
  prNumber: z.number().int().min(1),
  title: z.string(),
  summary: z.string(),
  changedFiles: z.array(z.string()),
  affectedNodeIds: z.array(z.string()),
  blastRadius: z.enum(["low", "medium", "high"]),
  architecturalImpact: z.string(),
  walkthroughSteps: z.array(WalkthroughStepSchema),
});
export type PrAnalysis = z.infer<typeof PrAnalysisSchema>;

export const HealthResponseSchema = z.object({
  status: z.literal("ok"),
  version: z.string(),
  timestamp: z.string().datetime(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
```

`packages/shared/package.json` exports `"main"`/`"types"` pointing at `src/index.ts` (or `src/schemas.ts` re-exported by `src/index.ts`) so both `tsx` (API) and Vite (web) can consume TypeScript directly.

## API Design (`apps/api`)

**Stack:** Node.js 22+, Express, TypeScript, `tsx` as runtime, `zod`, `@google/genai` and `tar` installed now for later phases (unused-but-importable is avoided; they are declared as dependencies without dead import code).

### Health endpoint contract

`GET /api/health` → 200:

```json
{
  "status": "ok",
  "version": "0.1.0",
  "timestamp": "2025-01-01T00:00:00.000Z"
}
```

`src/routes/health.ts` constructs the payload, validates it with `HealthResponseSchema.parse(...)` (parse, not merely type-assert), and returns it. Validation failure falls through to the error handler.

### `src/index.ts` (sketch)

```typescript
import express from "express";
import { healthRouter } from "./routes/health.js";
import { errorHandler } from "./middleware/errorHandler.js";

const app = express();
app.use(express.json());
app.use("/api/health", healthRouter);
app.use(errorHandler);

const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => {
  console.log(`RepoLens API listening on :${port}`);
});
```

Note NodeNext ESM imports use `.js` extensions in specifiers.

### Error handling

`src/middleware/errorHandler.ts` — a four-argument Express error middleware: responds 500 with `{ error: string }` for unexpected errors and 400 with Zod issues for validation failures (`error instanceof z.ZodError`). The handler never leaks stack traces in production responses.

### Environment

`PORT` read from `process.env` defaulting to `4000`. No secrets are hardcoded; `.env` is loaded manually or by the developer's environment (a later phase may add `dotenv`; Phase 1 keeps the dependency surface minimal).

## Web Design (`apps/web`)

**Stack:** Vite, React 19, TypeScript (strict), Tailwind CSS v4 via `@tailwindcss/vite` (no `tailwind.config.js`, no PostCSS config needed in v4).

### `vite.config.ts`

```typescript
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      "/api": { target: "http://localhost:4000", changeOrigin: true },
    },
  },
});
```

### Health-ping flow (fetch → parse → display)

1. `App` mounts, `useEffect` fires.
2. `fetch(`${import.meta.env.VITE_API_URL ?? ""}/api/health`)` — in dev the Vite proxy also serves `/api`, so both paths work.
3. Response is parsed with `HealthResponseSchema` (shared schema) via `.safeParse(await res.json())`.
4. On success: state `{ kind: "ok", payload }` → green badge "API online" plus version.
5. On fetch failure, non-200, or schema failure: state `{ kind: "error", message }` → red badge "API offline". The component never crashes on a malformed response.

```tsx
const [state, setState] =
  useState<{ kind: "loading" } | { kind: "ok"; payload: HealthResponse } | { kind: "error"; message: string }>({ kind: "loading" });

useEffect(() => {
  (async () => {
    try {
      const res = await fetch(`${import.meta.env.VITE_API_URL ?? ""}/api/health`);
      const parsed = HealthResponseSchema.safeParse(await res.json());
      if (!res.ok || !parsed.success) {
        setState({ kind: "error", message: "Invalid health response" });
        return;
      }
      setState({ kind: "ok", payload: parsed.data });
    } catch {
      setState({ kind: "error", message: "API unreachable" });
    }
  })();
}, []);
```

### `src/index.css`

```css
@import "tailwindcss";
```

### `src/main.tsx`

Standard React 19 root: `createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>)`.

Dependencies declared now for later phases (`@xyflow/react`, `dagre`, `lucide-react`, `shiki`) are installed but not imported anywhere yet — declared as dependencies without dead code. This is acceptable for Phase 1 since they are forward-declared foundation deps; no unreachable code is written.

## Workspace Protocol

`apps/*/package.json` reference shared contracts as:

```json
"dependencies": { "@repo-lens/shared": "workspace:*" }
```

npm workspaces resolves `workspace:*` to the local `packages/shared` via link. Vite and `tsx` both consume the TypeScript source directly (shared's `package.json` points `main`/`types` at `src/index.ts`), so no build step is needed for shared during development.

## Error Handling

- **API**: central Express error middleware (`src/middleware/errorHandler.ts`). Zod `ZodError` → 400 with the `issues` array. Any other `Error` → 500 `{ error: string }`. Stack traces are never included in response bodies.
- **Web**: the health-ping `useEffect` wraps the entire fetch-and-parse flow in `try/catch`. Any of these conditions transitions state to `{ kind: "error" }`: network failure, non-200 response, or `HealthResponseSchema.safeParse` failure. The component renders an "API offline" badge and never throws an unhandled error.

## Verification Gate (Phase 1 completion)

1. `npm install` at root — succeeds with no errors.
2. `npm run typecheck` — zero type errors in all workspaces.
3. `npm test` — passes (zero test files is acceptable; must not error).
4. `npm run dev --workspace=apps/api` — binds to port 4000, `/api/health` returns a `HealthResponse`-valid payload.
5. `npm run dev --workspace=apps/web` — Vite dev server starts, page loads, badge shows "API online" when the API is up.

## Correctness Properties

*A property is a characteristic that should hold across all valid executions — a formal statement of what the system must do, bridging human-readable specs and machine-verifiable guarantees.*

### Property 1: Ingest URL grammar acceptance

*For any* string `url`, `IngestRequestSchema` accepts `url` if and only if `url` matches the GitHub grammar `https://github.com/{owner}/{repo}` or `https://github.com/{owner}/{repo}/pull/{n}` (with optional trailing slash), where `owner` and `repo` are non-empty alphanumeric/hyphen/underscore/dot strings and `n` is a positive integer; all other strings (other hosts, missing owner, non-numeric PR ids) are rejected.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4**

### Property 2: Citation line bounds

*For any* integers `s, e`, `CitationSchema` accepts the pair when `s >= 1` and `e >= s`, and rejects any pair with `s < 1`, `e < 1`, or `s > e`.

**Validates: Requirements 6.1, 6.3**

### Property 3: Shared schema structural validity

*For any* object satisfying the field constraints of `RepoFileSchema`, `ArchitectureMapSchema` (including valid layer enum values), `ImplementQueryResponseSchema`, `PrAnalysisSchema` (including valid `blastRadius` enum), or `HealthResponseSchema` (status `"ok"`, ISO-8601 timestamp), the corresponding schema parse succeeds; for any object missing a required field, carrying an invalid enum value, or violating a numeric bound, the parse fails.

**Validates: Requirements 4.1, 4.2, 5.1, 5.2, 5.3, 5.4, 7.1, 7.2, 7.3, 8.1, 8.2, 8.3, 9.1, 9.2**

### Property 4: Cross-workspace import isolation

*For any* TypeScript source file under `apps/web`, no import specifier resolves to a module under `apps/api`; *for any* source file under `apps/api`, no import specifier resolves to a module under `apps/web`; and every symbol used by both apps is imported from `@repo-lens/shared`.

**Validates: Requirements 1.6, 12.2**

### Property 5: Health payload conformance (integration property)

*For any* execution of the API, every response from `GET /api/health` carries HTTP 200 and a body that `HealthResponseSchema.safeParse` accepts; the web shell renders an error state for *any* response that fails this parse or is unreachable.

**Validates: Requirements 10.2, 10.3, 11.2, 11.3**

### Property 6: Secrets via environment only

*For any* source file in the repository, the string `GEMINI_API_KEY` value is never a literal — secrets are read exclusively via `process.env`, and `.env.example` lists exactly the five environment variables the system reads (`GEMINI_API_KEY`, `GEMINI_MODEL`, `GITHUB_TOKEN`, `PORT`, `VITE_API_URL`).

**Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 14.1, 14.2, 14.3, 14.4**

## Testing Strategy

- **Property tests (optional sub-tasks):** Properties 1–3 are pure-function tests over Zod schemas using `vitest` + a generator (random owners/repos/PR numbers/line pairs). 100+ iterations each, in `packages/shared`.
- **Integration tests (optional sub-tasks):** Property 5 verified with 2–3 examples against the running Express app (fetch `/api/health`, assert 200 + schema parse; PORT env respected).
- **Smoke/verification gate:** Properties 4 and 6 and Requirements 12–13 are enforced by `npm run typecheck`, `npm test`, and the startup gate — single execution, no randomization.
- Phase 1 may ship with zero test files; the gate only requires that `npm test` not error. Property-test sub-tasks are marked optional.
