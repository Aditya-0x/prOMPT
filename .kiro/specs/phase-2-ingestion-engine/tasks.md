# Implementation Plan: Phase 2 — GitHub Repository & PR Ingestion Engine

## Overview

Build the ingestion engine in `apps/api` as pure, unit-testable core modules (`githubUrlParser`, `corpus/*`) plus an impure orchestration layer (`githubClient`, `repoIngester`, `prFetcher`, `sessionStore`) and two REST endpoints. Property tests use fast-check; integration tests mock the GitHub API boundary. Each task ends with wiring into the previous step; the final checkpoint runs the full typecheck/test gate.

## Tasks

- [ ] 1. Shared response schemas and dependencies
  - [ ] 1.1 Add `RepoMetadataSchema`, `PrDiffSchema`, `IngestResponseSchema`, `FileContentResponseSchema` to `packages/shared/src/schemas.ts` with inferred types, re-exported from `index.ts`
    - _Requirements: 9.2, 10.1_
  - [ ] 1.2 Install `ignore@^7.0.17` (apps/api dependency) and `fast-check` (apps/api devDependency); verify root `npm install` succeeds
    - _Requirements: 4.6, 12.2_

- [ ] 2. HTTP error helper and GitHub client
  - [ ] 2.1 Implement `apps/api/src/services/httpError.ts` (HttpError class + badRequest/notFound/rateLimited/upstream helpers); extend `errorHandler` middleware with an `HttpError` branch mapping status and message
    - _Requirements: 11.1, 11.2, 11.3_
  - [ ] 2.2 Implement `apps/api/src/services/githubClient.ts` (githubFetch: User-Agent, `Accept: application/vnd.github+json`, optional Bearer token from `GITHUB_TOKEN`; centralize 404→404, 429/403-with-zero-remaining→429, other→502, network throw→502 mapping)
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_
  - [ ]* 2.3 Write unit tests for HttpError mapping and example tests for the status mapping of mocked responses (404, 429, 403 zero-remaining, 500, network throw)
    - _Requirements: 11.1, 11.2, 2.3, 2.4, 2.5_

- [ ] 3. GitHub URL parser (pure)
  - [ ] 3.1 Implement `apps/api/src/services/githubUrlParser.ts` (parseGitHubUrl accepting repo/tree/pull grammars, trailing slash, `www.` normalization; descriptive 400 errors naming host, missing segment, invalid PR number, or unsupported extra segment)
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7_
  - [ ]* 3.2 Write property test for URL round trip
    - **Property 1: URL parse round trip**
    - **Validates: Requirements 1.1, 1.2, 1.3**
  - [ ]* 3.3 Write property test for URL rejection
    - **Property 2: URL parse rejection**
    - **Validates: Requirements 1.4, 1.5, 1.6, 1.7**

- [ ] 4. Corpus noise filter (pure)
  - [ ] 4.1 Implement `apps/api/src/corpus/fileFilter.ts` (directory noise set, lockfile names, `*.min.*` pattern, binary extension set, `maxFileBytes` default 200 KB, `buildGitignoreMatcher` wrapping the `ignore` package; `shouldIncludeFile` as the conjunction of all rules)
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_
  - [ ]* 4.2 Write property test for filter conjunction
    - **Property 3: Noise filter is the conjunction of its rules**
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6**
  - [ ]* 4.3 Write edge-case unit tests at the 200 KB boundary (exactly at limit included, one byte above excluded) and for gitignore-matched paths
    - _Requirements: 4.5, 4.6_

- [ ] 5. Corpus compiler (pure)
  - [ ] 5.1 Implement `apps/api/src/corpus/lineStamp.ts` (stampFile: `=== FILE: {path} ({n} lines) ===` header, `L{n}: ` lines 1-based zero-padded to 4 digits, empty-file handling)
    - _Requirements: 5.2, 5.3_
  - [ ] 5.2 Implement `apps/api/src/corpus/corpusCompiler.ts` (three-group deterministic ordering — root configs, source dirs, rest, alphabetical; token estimate `ceil(chars/4)`; budget truncation with priority-first inclusion, `budget:`-reasoned skips; stats: fileCount, totalLines, estimatedTokens, skippedCount)
    - _Requirements: 5.1, 6.1, 6.2, 6.4, 6.5, 6.6_
  - [ ]* 5.3 Write property test for stamping format
    - **Property 6: Line stamping format is exact**
    - **Validates: Requirements 5.2, 5.3**
  - [ ]* 5.4 Write property test for compilation determinism and confluence
    - **Property 5: Corpus compilation is order-independent and deterministic**
    - **Validates: Requirements 5.1, 5.4, 5.5**
  - [ ]* 5.5 Write property test for token estimate and budget truncation
    - **Property 7: Token estimates are chars/4 rounded up**
    - **Property 8: Budget truncation respects the cap and priorities**
    - **Validates: Requirements 6.1, 6.6, 6.4, 6.5**
  - [ ]* 5.6 Write property test for the filter/compiler partition invariant
    - **Property 4: Skipped and included partition the input**
    - **Validates: Requirements 4.7, 6.6**
  - [ ]* 5.7 Write example-based unit tests for budget resolution order (request `maxTokens` > `MAX_CORPUS_TOKENS` env > 850,000 default) and zero-line file stamping
    - _Requirements: 6.2, 6.3, 5.3_

- [ ] 6. Checkpoint - Pure modules verified
  - Ensure all tests pass, ask the user if questions arise.
  - Run `npm run typecheck` and `npm test` at the root; fix any failures before proceeding.

- [ ] 7. PR fetcher and repo ingester (impure)
  - [ ] 7.1 Implement `apps/api/src/services/prFetcher.ts` (fetchPrData: PR metadata via `GET /repos/{owner}/{repo}/pulls/{n}` for title, head/base SHAs; changed files and per-file unified diffs; 404 → notFound naming the PR)
    - _Requirements: 7.1, 7.2, 7.5_
  - [ ] 7.2 Implement `apps/api/src/services/repoIngester.ts` (ingestRepository: resolve ref, fetch metadata + head SHA, download tarball as `GET /repos/{owner}/{repo}/tarball/{ref}`, `fs.mkdtemp` under `os.tmpdir()`, `tar.x` with `cwd`, strip `{owner}-{repo}-{sha}/` prefix, walk and read files, load root `.gitignore`, apply fileFilter, infer language by extension, call compileCorpus with resolved budget, `finally`-cleanup of the temp dir; PR URLs ingest at PR head with `pr` payload attached)
    - _Requirements: 2.1, 2.2, 3.1, 3.2, 3.3, 3.4, 3.5, 7.3, 7.4_
  - [ ]* 7.3 Write integration tests with a locally generated fixture tarball (root prefix present, noise files present) asserting prefix stripping, filtering, and temp-dir cleanup
    - _Requirements: 3.3, 4.1, 3.4_
  - [ ]* 7.4 Write integration tests with mocked `githubFetch` for 404 repo, 429 rate limit, 502 upstream, and PR-head ingestion wiring
    - _Requirements: 2.3, 2.4, 2.5, 7.3_

- [ ] 8. Session store
  - [ ] 8.1 Implement `apps/api/src/store/sessionStore.ts` (SessionStore class: UUID keys, filesByPath map, corpus, optional pr payload, `architectureMap: null` placeholder, default TTL 30 min, 60 s unref'd sweep interval, last-access refresh on get, `stop()`; export a singleton wired to process shutdown)
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6_
  - [ ]* 8.2 Write example-based tests with fake timers for TTL expiry, access refresh, cleanup sweep, and `stop()` timer cancellation
    - _Requirements: 8.3, 8.4, 8.5, 8.6_

- [ ] 9. REST endpoints and wiring
  - [ ] 9.1 Implement `apps/api/src/routes/ingest.ts` (`POST /api/ingest`: IngestRequestSchema validation, URL parse, PR branch fetch, ingestion, session creation, 200 response with sessionId, repo metadata, stats, fileTree; error propagation 400/404/429/502 via errorHandler)
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5_
  - [ ] 9.2 Implement `apps/api/src/routes/sessions.ts` (`GET /api/sessions/:sessionId/file?path=...`: session lookup, path normalization with `..` traversal rejected as 400, content+lineCount response, 404 for unknown session or path); mount both routers in `app.ts`
    - _Requirements: 10.1, 10.2, 10.3, 11.2_
  - [ ]* 9.3 Write integration tests for both endpoints with a mocked ingester and seeded store (200 ingest, 400 validation, 400 parse, 404 session, 404 file, 429/502 propagation, 200 file content)
    - _Requirements: 9.1, 9.3, 9.4, 9.5, 10.1, 10.2, 10.3_

- [ ] 10. Final checkpoint - Verification gate
  - Ensure all tests pass, ask the user if questions arise.
  - Run `npm run typecheck` (zero errors across all workspaces) and `npm test` (single-run, all green) at the root; add `.env.example` entries for `MAX_CORPUS_TOKENS` if newly introduced; fix any failures before declaring Phase 2 complete.
  - _Requirements: 12.1, 12.2, 6.3_

## Notes

- Tasks marked with `*` are optional test sub-tasks (skippable for a faster pass, but strongly recommended — the verification gate requires the parser, filter, stamping, and budget tests).
- Property numbers refer to the Correctness Properties section of `design.md`.
- The corpus compiler and URL parser must stay pure (no network/filesystem) so Properties 1–8 run without mocks.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["2.1", "3.1", "4.1", "5.1"] },
    { "id": 2, "tasks": ["2.2", "5.2"] },
    { "id": 3, "tasks": ["2.3", "3.2", "3.3", "4.2", "4.3", "5.3", "5.4", "5.5", "5.6", "5.7"] },
    { "id": 4, "tasks": ["6"] },
    { "id": 5, "tasks": ["7.1", "7.2", "8.1"] },
    { "id": 6, "tasks": ["7.3", "7.4", "8.2", "9.1", "9.2"] },
    { "id": 7, "tasks": ["9.3"] },
    { "id": 8, "tasks": ["10"] }
  ]
}
```
