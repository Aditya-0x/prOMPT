# Implementation Plan: Phase 1 — Monorepo Scaffold

## Overview

Scaffold the RepoLens npm-workspaces monorepo in five phases: root config (A), shared contracts (B), API shell (C), web shell (D), verification gate (E). Tasks are atomic, ordered by dependency, and reference requirements by number. Implementation language: TypeScript (strict).

## Tasks

### Phase A: Root Scaffold

- [x] 1. Create root package.json with workspaces and scripts
  - `workspaces: ["apps/web", "apps/api", "packages/shared"]`
  - `dev`: `concurrently "npm run dev --workspace=apps/api" "npm run dev --workspace=apps/web"` (add `concurrently` to root devDependencies)
  - `build`: `npm run build --workspaces --if-present`
  - `typecheck`: `tsc --noEmit --project` for each of `packages/shared`, `apps/api`, `apps/web`
  - `test`: `npm test --workspaces --if-present`
  - Private root package, name `repolens`
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_

- [x] 2. Create tsconfig.base.json
  - `strict: true`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `forceConsistentCasingInFileNames`, `esModuleInterop`, `skipLibCheck`, `module: NodeNext`, `moduleResolution: NodeNext`, `target: ES2022`
  - _Requirements: 12.1, 12.2_

- [x] 3. Create .env.example and .gitignore
  - `.env.example`: `GEMINI_API_KEY=`, `GEMINI_MODEL=gemini-2.5-pro`, `GITHUB_TOKEN=`, `PORT=4000`, `VITE_API_URL=http://localhost:4000` (GITHUB_TOKEN documented as optional in a comment)
  - `.gitignore`: `node_modules/`, `dist/`, `.env`
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6_

### Phase B: packages/shared

- [x] 4. Create packages/shared/package.json and tsconfig.json
  - Name `@repo-lens/shared`, `type: module`, deps: `zod`; devDeps: `typescript`, `vitest`
  - `main`/`types` point at `src/index.ts`; scripts: `build` (tsc), `test` (`vitest run`)
  - `tsconfig.json` extends `../../tsconfig.base.json` with `"declaration": true`
  - _Requirements: 1.1, 1.6_

- [x] 5. Write packages/shared/src/schemas.ts and src/index.ts
  - `CitationSchema` + `Citation` (line bounds refinement: `startLine >= 1`, `endLine >= startLine`, `symbol?`, `verified?`)
  - `IngestRequestSchema` + `IngestRequest` (GitHub repo/PR URL regex, `branch?`, `maxTokens` positive int)
  - `RepoFileSchema` + `RepoFile`
  - `ArchitectureNodeSchema` + `ArchitectureNode` (layer enum: frontend/backend/data/infra/shared/external)
  - `ArchitectureEdgeSchema` + `ArchitectureEdge` (evidence: Citation[])
  - `ArchitectureMapSchema` + `ArchitectureMap`
  - `ImplementationStepSchema`, `ImplementQueryResponseSchema` + `ImplementQueryResponse`
  - `WalkthroughStepSchema`, `PrAnalysisSchema` + `PrAnalysis` (blastRadius: low/medium/high)
  - `HealthResponseSchema` + `HealthResponse` (status literal "ok", ISO datetime timestamp)
  - `src/index.ts` re-exports everything from `schemas.ts`
  - No `any` anywhere
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 4.1, 4.2, 5.1, 5.2, 5.3, 5.4, 6.1, 6.2, 6.3, 7.1, 7.2, 7.3, 8.1, 8.2, 8.3, 9.1, 9.2_

- [x] 6. Write property tests for shared schemas
  - **Property 1: Ingest URL grammar acceptance** — valid owner/repo and owner/repo/pull/N URLs (random owners, repos, PR numbers, trailing-slash variants) always accepted; other hosts, bare host, missing owner, non-numeric PR always rejected
  - **Property 2: Citation line bounds** — for any positive ints s <= e accepted; s < 1, e < 1, or s > e rejected
  - **Property 3: Shared schema structural validity** — random valid payloads of every schema parse; missing required fields, invalid enum values, and violated numeric bounds fail
  - **Validates: Requirements 3.2, 3.3, 3.4, 6.3, 4.1, 5.1, 7.1, 8.1, 9.1**
  - _Requirements: 3.2, 3.3, 3.4, 6.3, 4.1, 4.2, 5.1, 5.2, 5.3, 5.4, 7.1, 7.2, 7.3, 8.1, 8.2, 8.3, 9.1, 9.2_

### Phase C: apps/api

- [x] 7. Create apps/api/package.json and tsconfig.json
  - Name `@repo-lens/api`, `type: module`; deps: `express`, `zod`, `tsx`, `@google/genai`, `tar`, `@repo-lens/shared` (`workspace:*`); devDeps: `typescript`, `@types/node`, `@types/express`, `vitest`
  - Scripts: `dev` (`tsx watch src/index.ts`), `test` (`vitest run`)
  - `tsconfig.json` extends `../../tsconfig.base.json` with `outDir: dist`, `types: ["node"]`
  - _Requirements: 1.6, 10.1, 10.4_

- [x] 8. Write apps/api/src/routes/health.ts and src/middleware/errorHandler.ts
  - `health.ts`: `GET /api/health` builds payload `{ status: "ok", version, timestamp }`, validates with `HealthResponseSchema.parse`, responds 200
  - `errorHandler.ts`: four-arg Express error middleware — `ZodError` → 400 with issues; other errors → 500 `{ error }`; no stack traces
  - _Requirements: 10.2, 10.3, 9.1_

- [x] 9. Write apps/api/src/index.ts (bootstrap + wiring)
  - Express app, `express.json()`, mount health router at `/api/health`, mount error handler last
  - Read `PORT` from `process.env` (default 4000), `app.listen` with a startup log
  - NodeNext ESM imports with `.js` extensions
  - _Requirements: 10.1, 10.2, 10.4_

- [x] 10. Write integration tests for the health endpoint
  - **Property 5: Health payload conformance** — `GET /api/health` returns 200 and a body that `HealthResponseSchema.safeParse` accepts; PORT env var respected
  - **Validates: Requirements 10.2, 10.3, 9.1**
  - _Requirements: 10.2, 10.3_

### Phase D: apps/web

- [x] 11. Create apps/web/package.json, tsconfig.json, vite.config.ts, index.html
  - Name `@repo-lens/web`; deps: `react@19`, `react-dom@19`, `@xyflow/react`, `dagre`, `lucide-react`, `shiki`, `@repo-lens/shared` (`workspace:*`); devDeps: `vite`, `@vitejs/plugin-react`, `typescript`, `tailwindcss@4`, `@tailwindcss/vite`, `vitest`, `@types/react`, `@types/react-dom`
  - Scripts: `dev` (`vite`), `build` (`vite build`), `test` (`vitest run`)
  - `tsconfig.json` extends `../../tsconfig.base.json` with `jsx: react-jsx`, `moduleResolution: bundler`, DOM lib
  - `vite.config.ts`: react plugin, `@tailwindcss/vite` plugin, `/api` proxy to `http://localhost:4000`
  - `index.html` with `<div id="root">` and module script pointing at `/src/main.tsx`
  - _Requirements: 11.1, 11.4, 1.6_

- [x] 12. Write apps/web/src files (main.tsx, App.tsx, index.css)
  - `index.css`: `@import "tailwindcss";` (Tailwind v4 — no postcss config, no tailwind.config)
  - `main.tsx`: React 19 `createRoot` render inside `StrictMode`
  - `App.tsx`: on mount fetch `${import.meta.env.VITE_API_URL ?? ""}/api/health`, `HealthResponseSchema.safeParse` the JSON; success → green "API online" badge with version; failure (network / non-200 / schema) → red "API offline" badge; loading state while pending; no crash on malformed responses
  - _Requirements: 11.1, 11.2, 11.3, 11.4_

- [x] 13. Write example-based component tests for App
  - Mock fetch success → "API online" badge; mock fetch failure → "API offline" badge; malformed JSON → "API offline" badge
  - _Requirements: 11.2, 11.3_

### Phase E: Verification Gate

- [x] 14. Run npm install from the repository root
  - All workspace dependencies install without errors; workspace links resolve
  - _Requirements: 13.1_

- [x] 15. Run npm run typecheck from the repository root
  - Zero type errors across `packages/shared`, `apps/api`, `apps/web`
  - _Requirements: 12.1, 12.2, 13.2_

- [x] 16. Run npm test from the repository root
  - Passes (zero test files is acceptable; must not error)
  - _Requirements: 13.3_

- [ ] 17. Verify server and dev-server startup
  - `npm run dev --workspace=apps/api` binds to port 4000; `GET /api/health` returns a HealthResponse-valid payload
  - `npm run dev --workspace=apps/web` starts the Vite dev server; page loads and shows "API online" with the API running (the web page is run manually by the user; the task verifies the Vite server starts without error)
  - _Requirements: 13.4, 10.2, 10.3, 10.4, 11.2_

- [~] 18. Final checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` (6, 10, 13) are optional test tasks; skipping them still satisfies the Phase 1 gate, since `npm test` may pass with zero test files.
- Dependencies: 1 → 2, 3 (independent of each other); 4 → 5 → 6; 7 → 8 → 9 → 10; 11 → 12 → 13; 14 requires all of Phase A–D; 15–17 run sequentially after 14.
- No secrets are hardcoded anywhere; `.env.example` is the only committed environment file.
- Dev servers (task 17) are started manually by the user per project conventions; automated verification covers install, typecheck, and tests.
- **Feature: phase-1-monorepo-scaffold, Property 1: Ingest URL grammar acceptance**
- **Feature: phase-1-monorepo-scaffold, Property 2: Citation line bounds**
- **Feature: phase-1-monorepo-scaffold, Property 3: Shared schema structural validity**
- **Feature: phase-1-monorepo-scaffold, Property 5: Health payload conformance**

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2", "3"] },
    { "id": 2, "tasks": ["4"] },
    { "id": 3, "tasks": ["5"] },
    { "id": 4, "tasks": ["6", "7"] },
    { "id": 5, "tasks": ["8"] },
    { "id": 6, "tasks": ["9"] },
    { "id": 7, "tasks": ["10", "11"] },
    { "id": 8, "tasks": ["12"] },
    { "id": 9, "tasks": ["13", "14"] },
    { "id": 10, "tasks": ["15"] },
    { "id": 11, "tasks": ["16"] },
    { "id": 12, "tasks": ["17"] },
    { "id": 13, "tasks": ["18"] }
  ]
}
```
