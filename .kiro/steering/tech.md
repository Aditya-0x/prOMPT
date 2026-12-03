---
inclusion: always
---

# RepoLens — Tech Steering

## Repository Structure

Monorepo using **npm workspaces**:

- `apps/web` — Frontend
  - React 19, Vite, TypeScript, Tailwind CSS v4
  - `@xyflow/react` for the interactive architecture map / node graph
  - `dagre` for automatic graph layout
  - `lucide-react` for icons
  - `shiki` or `prism-react-renderer` for syntax-highlighted code snippets (with line numbers aligned to citations)
- `apps/api` — Backend
  - Node.js 22+, Express, TypeScript, executed with `tsx`
  - `zod` for request/response validation
  - `@google/genai` for the Gemini API
  - `tar` for unpacking downloaded repository archives
  - `ignore` for respecting `.gitignore` rules when building the corpus
- `packages/shared` — Shared Zod schemas and TypeScript types used by both apps (API request/response contracts, corpus entry types, citation types)

Cross-workspace imports must go through `packages/shared`; `apps/web` and `apps/api` must not import from each other.

## Gemini API Standards

- Always use the official **`@google/genai`** SDK — never raw REST calls or unofficial wrappers.
- The model is configurable via the `GEMINI_MODEL` env var. Default to `gemini-2.5-pro` or the latest Gemini 3/4 long-context model available.
- **Request structure for implicit context caching:** every request must be ordered as
  1. **Static system instructions** (agent role, citation format, output schema)
  2. **Deterministic, sorted codebase corpus** (stable ordering, so the prefix is identical across requests)
  3. **Dynamic user question LAST**

  This maximizes Gemini's automatic **implicit context caching**: the long, unchanged prefix (instructions + corpus) gets cache-priced, and only the short, varying tail pays full input cost. Never interleave user-specific content before the corpus.
- API keys are read from environment variables only (see verification.md).

## Code Style

- Strict TypeScript everywhere: `strict: true` in every workspace's `tsconfig.json`.
- **No `any`** — use `unknown` with narrowing, generics, or proper types from `@google/genai` / `zod` inference.
- Clean, modular files: one clear responsibility per file, no mega-modules.
- **Zero dead code**: no unused exports, commented-out blocks, or unreachable branches. Lint must catch unused symbols.
- Validate all external input at trust boundaries (GitHub URLs, PR numbers, API request bodies) with Zod schemas from `packages/shared`.
