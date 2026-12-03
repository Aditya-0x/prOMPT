---
inclusion: always
---

# RepoLens — Verification Steering

## Phase Verification

- After **every phase** (and before declaring any task complete), run:
  - `npm run typecheck` — across all workspaces (root script that fans out to `apps/web`, `apps/api`, `packages/shared`)
  - `npm test` — across all workspaces, single-run mode (no watch)
- A phase is not done until both pass cleanly. Fix failures before moving on.

## Citation Integrity

- **Never fabricate file paths or line numbers in AI responses.**
- Every citation (`file:startLine-endLine`) returned to the user must be **validated against the ingested repository index** before display: the file must exist in the corpus and the line range must fall within the file's actual bounds.
- Citations that fail validation are dropped or re-queried — never shown unverified.
- Line numbers refer to the ingested corpus (deterministic ordering), so they remain stable for the same repository state.

## Secrets Management

- Secrets live strictly in `.env` — **never hardcode API keys** (Gemini, GitHub tokens, etc.) in source, config, or logs.
- Maintain a committed `.env.example` listing every required variable (e.g. `GEMINI_API_KEY`, `GEMINI_MODEL`) with safe placeholder values.
- `.env` is gitignored; `.env.example` is committed and kept in sync whenever a new env var is introduced.
