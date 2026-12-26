# RepoLens

[![Live Demo](https://img.shields.io/badge/Live%20Demo-Vercel-000000?style=flat-square&logo=vercel)](https://prompt-flame-psi.vercel.app/)

RepoLens is a Live Codebase & PR Onboarding Agent powered by the Google Gemini API long context window. Submit any public GitHub repository or Pull Request URL to generate an interactive architecture map, trace module-to-module connections, ask implementation questions with verified `file:line` citations, and inspect PR blast-radius walkthroughs.

- **Live App:** https://prompt-flame-psi.vercel.app/
- **Repository:** https://github.com/Aditya-0x/prOMPT

---

## Architecture Overview

Monorepo using **npm workspaces**, deployed as **Vercel Services** (`vercel.json`):

- **`packages/shared`** (`@repo-lens/shared`) — Canonical Zod schemas and inferred TypeScript types shared across API and Web (`IngestRequestSchema`, `ArchitectureMapSchema`, `ConnectionsResponseSchema`, `ImplementQueryResponseSchema`, `PrAnalysisSchema`, `CitationSchema`, `IngestSseStageEventSchema`, etc.).
- **`apps/api`** (`@repo-lens/api`) — Node.js 22+ / Express + TypeScript backend (Vercel serverless `src/app.ts` default export + Blob-backed session persistence):
  - Downloads public GitHub tarballs (`POST /api/ingest` and SSE `POST /api/ingest/stream`), filters noise/`.gitignore`, stamps deterministic `L####:` line numbers, and compiles a token-budgeted corpus (`src/corpus/`, `src/services/repoIngester.ts`).
  - Syncs `packages/shared/src/schemas.ts` into `apps/api/src/shared/schemas.ts` via `scripts/sync-shared.mjs` (`prebuild`) so serverless deployments bundle zero broken workspace symlinks.
  - Integrates with the official `@google/genai` SDK (`src/services/geminiClient.ts`) using `gemini-4-hydrogen` at `thinkingLevel: LOW` by default, memoized JSON Schemas, latency/cache telemetry logs, 503 cooldown + Flash fallback, 1 automatic schema-validation retry, and citation verification against the ingested repository index (`src/services/citationVerifier.ts`).
  - Exposes session endpoints for architecture mapping, connection deep-dives, implementation Q&A, PR blast-radius analysis, per-file source, and per-file PR unified diffs.
- **`apps/web`** (`@repo-lens/web`) — React 19 + Vite + TypeScript + Tailwind CSS v4 frontend (vendor-chunked via Rollup `manualChunks`, custom round SVG favicon):
  - Interactive Architecture Map (`@xyflow/react` + `dagre`) with layer color-coding, Top-Down/Left-Right layout toggle, search, MiniMap, hover neighbor highlighting, and PR blast-radius overlays.
  - Feature Implementation Q&A (`Ask & Implement`) with multi-turn history, clickable module focus pills, and verified/unverified citation badges.
  - Slide-over `CodeCitationDrawer` with Shiki syntax highlighting, `startLine..endLine` auto-scroll/highlighting, `Full File | PR Diff` toggle, copy `path:lines`, and GitHub blob links.
  - Exports for Mermaid flowcharts (`.mmd`) and `ONBOARDING.md`.

---

## Environment Setup

Copy `.env.example` to `.env` at the repository root and configure your keys (never commit `.env`):

```env
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-4-hydrogen
GEMINI_THINKING_LEVEL=low # optional: minimal | low | medium | high (clamped to low on Gemini 4)
GITHUB_TOKEN=             # Optional: raises GitHub API limit from 60 to 5,000 req/hr
PORT=4000
MAX_CORPUS_TOKENS=850000
```

> **Note:** Leave `VITE_API_URL` unset during local `npm run dev` so Vite proxies `/api/*` directly to `http://localhost:4000` on the same origin. Deprecated models (`gemini-1.5-*`, `gemini-2.0-*`, `gemini-2.5-*`, `gemini-4-argon`) are automatically mapped to `gemini-4-hydrogen`.

---

## Workspace Scripts

Run from the repository root:

- `npm install` — Install dependencies for all workspaces.
- `npm run dev` — Build `packages/shared`, then start `apps/api` (`:4000`) and `apps/web` (`:5173`) concurrently.
- `npm run typecheck` — Run `tsc --noEmit` across `packages/shared`, `apps/api`, and `apps/web`.
- `npm test` — Run Vitest across all workspaces (`161` tests: `36` shared, `99` api, `26` web).
- `npm run build` — Build `packages/shared`, `apps/api` (with `prebuild` shared sync), and `apps/web` (`vite build`).

---

## Gemini Implicit Prefix Caching Design

To maximize Gemini's automatic implicit context caching across `architecture`, `connections`, `ask`, and `pr-analysis` requests within a session:

1. **Static System Instruction** (`buildSystemInstruction()` in `apps/api/src/services/geminiClient.ts`) — Contains zero timestamps, session IDs, or dynamic state.
2. **Deterministic Sorted Corpus** (`buildStablePrefix(session)`) — Built with deterministic file ordering (`orderFiles()` in `apps/api/src/corpus/corpusCompiler.ts`) and `L####:` line numbers, placed first in `contents`.
3. **Dynamic Turn Last** — User questions, conversation `history`, `ArchitectureMap` module context, and PR diffs are appended *after* the cached `[systemInstruction, corpusContent]` prefix. Schema validation retries append feedback at the tail so the prefix remains byte-identical.

---

## Usage: Repo & PR Modes

- **Repository Mode**: Enter `https://github.com/owner/repo` (plus an optional `Subfolder Path` such as `packages/core` for large monorepos) or click a quick preset. Live SSE stages stream ingestion progress into the Architecture Map, Connection Deep-Dive, and `Ask & Implement` (`Cmd/Ctrl+K`) views.
- **PR Mode**: Enter `https://github.com/owner/repo/pull/123`. RepoLens ingests the PR head ref, fetches per-file diffs, auto-generates the Architecture Map and PR Blast-Radius analysis, pulses affected modules by severity (`low` / `medium` / `high`), enables the `"PR Impact Only"` canvas filter, populates the **PR Review** Guided Walkthrough, and unlocks the `Full File | PR Diff` toggle in the code drawer.
- **Shortcuts & Exports**: Press `Cmd/Ctrl+K` to jump to and focus the Q&A prompt; press `Esc` to close the code drawer or inspector. Use **Export `.mmd`** and **Export `.md`** in the top bar to download architecture diagrams and onboarding guides.
