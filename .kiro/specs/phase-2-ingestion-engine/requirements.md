# Requirements Document

## Introduction

Phase 2 of RepoLens builds the GitHub Repository and Pull Request Ingestion Engine in `apps/api`. The engine accepts a validated GitHub repository or pull request URL, fetches repository metadata and tarball content over the GitHub REST API, extracts the archive without the git CLI, filters noise files, compiles a deterministic line-numbered corpus string that fits a configurable token budget, and exposes the compiled corpus through REST endpoints backed by an in-memory session store. This phase delivers no Gemini integration and no architecture map generation; those belong to Phase 3. The engine's outputs (session, filesByPath, corpus, optional PR diff payload) are the grounding layer for all later phases.

## Glossary

- **System**: The RepoLens monorepo, comprising `apps/web`, `apps/api`, and `packages/shared`.
- **API**: The Express backend application in `apps/api`.
- **Parsed URL**: The structured result of parsing a GitHub URL: `{ type: "repo" | "pr", owner, repo, branch?, prNumber? }`.
- **Repository Metadata**: The subset of GitHub REST repository fields stored per session (owner, name, default branch, description, language, stars, forks, pushed-at).
- **Tarball**: The gzipped repository archive served by `https://api.github.com/repos/{owner}/{repo}/tarball/{ref}`.
- **Noise File**: A file excluded from the corpus by the filter rules: `.git`, `node_modules`, `dist`, `build`, `.next`, `vendor`, `__pycache__` directory contents; lockfiles; minified files; binary assets by extension; files larger than 200 KB; or files matched by the repository's own `.gitignore`.
- **Corpus**: The single deterministic string compiled from all ingested files, with every file stamped with a `=== FILE: path (N lines) ===` header and `L0001:`-prefixed lines.
- **Token Estimate**: `Math.ceil(charCount / 4)` for a file or corpus.
- **Token Budget**: The maximum token estimate of the compiled corpus, defaulting to 850,000, overridable per request via `maxTokens` or via environment configuration.
- **Priority File**: A file kept in the corpus when the Token Budget is exceeded: entry points, root config files, route files, model files, and files under core source directories.
- **Skipped File**: A file dropped from the corpus, either as a Noise File or because of Token Budget truncation, recorded in session metadata.
- **Session**: The server-side state for one ingested repository: Repository Metadata, filesByPath map, compiled Corpus, optional PR Diff Payload, and a placeholder architecture-map field.
- **Session TTL**: The lifetime of a Session after its last access, defaulting to 30 minutes.
- **Session Store**: The in-memory TTL store in `apps/api/src/store/sessionStore.ts` keyed by sessionId.
- **PR Diff Payload**: The pull request metadata and unified diff data fetched for a PR URL, including head/base SHAs, changed-file list, and per-file unified diffs.
- **HTTP Error Helper**: The API helper producing descriptive errors with status codes 400 (malformed URL), 404 (not found), 429 (rate limit), and 502 (upstream failure).

## Requirements

### Requirement 1: GitHub URL Parsing

**User Story:** As a developer, I want a URL parser that converts GitHub URLs into typed structures, so that ingestion requests carry a validated owner, repository, and optional pull request number.

#### Acceptance Criteria

1. WHEN the Ingest URL is `https://github.com/{owner}/{repo}` with optional trailing slash, THE URL Parser SHALL return a Parsed URL with `type: "repo"`, the extracted owner, and the extracted repo.
2. WHEN the Ingest URL is `https://github.com/{owner}/{repo}/pull/{n}` where `n` is a positive integer, THE URL Parser SHALL return a Parsed URL with `type: "pr"`, the extracted owner, repo, and prNumber `n`.
3. WHEN the Ingest URL contains a branch or tree path such as `https://github.com/{owner}/{repo}/tree/{branch}`, THE URL Parser SHALL return a Parsed URL with the branch extracted.
4. IF the Ingest URL host is not `github.com`, THEN THE URL Parser SHALL reject the URL with a 400-class error whose message names the offending host.
5. IF the Ingest URL is missing the owner or repo segment, THEN THE URL Parser SHALL reject the URL with a 400-class error whose message states the missing segment.
6. IF the Ingest URL's pull request number is zero, negative, or non-numeric, THEN THE URL Parser SHALL reject the URL with a 400-class error whose message states the invalid pull request number.
7. IF the Ingest URL contains path segments beyond a repository URL, a tree URL, or a pull URL, THEN THE URL Parser SHALL reject the URL with a 400-class error whose message names the first unsupported segment.

### Requirement 2: Repository Metadata Fetch

**User Story:** As a developer, I want repository metadata fetched over the GitHub REST API, so that sessions carry authoritative repository facts.

#### Acceptance Criteria

1. WHEN repository metadata is fetched, THE Repo Ingester SHALL send the `User-Agent` header and the `Accept: application/vnd.github+json` header to `https://api.github.com`.
2. WHEN the `GITHUB_TOKEN` environment variable is set, THE Repo Ingester SHALL send it as a Bearer Authorization header on every GitHub REST request; WHEN the variable is unset, THE Repo Ingester SHALL send the request unauthenticated.
3. IF the GitHub REST API responds with HTTP 404, THEN THE Repo Ingester SHALL raise an HTTP Error Helper error with status 404 naming the repository.
4. IF the GitHub REST API responds with HTTP 429 or HTTP 403 with a rate-limit remaining count of zero, THEN THE Repo Ingester SHALL raise an HTTP Error Helper error with status 429 whose message explains the GitHub rate limit.
5. IF the GitHub REST API responds with any other non-2xx status, THEN THE Repo Ingester SHALL raise an HTTP Error Helper error with status 502 whose message includes the upstream status code.

### Requirement 3: Tarball Download and Extraction

**User Story:** As a developer, I want the repository tarball downloaded and extracted without the git CLI, so that ingestion works on hosts without git installed.

#### Acceptance Criteria

1. WHEN the repository content is ingested, THE Repo Ingester SHALL download the tarball from `https://api.github.com/repos/{owner}/{repo}/tarball/{ref}` where `ref` is the requested branch, the default branch, or the PR head ref.
2. WHEN the tarball is extracted, THE Repo Ingester SHALL extract entries into a unique temporary directory under `os.tmpdir()` using the `tar` package's `tar.x` with the directory as `cwd`.
3. WHEN the tarball entries carry the GitHub root folder prefix `{owner}-{repo}-{sha}/`, THE Repo Ingester SHALL strip the prefix from every extracted path before treating the file as a repository file.
4. WHEN ingestion completes, THE Repo Ingester SHALL delete the temporary directory.
5. IF the tarball download or extraction fails, THEN THE Repo Ingester SHALL raise an HTTP Error Helper error with status 502 whose message names the failing step.

### Requirement 4: Noise Filtering

**User Story:** As a developer, I want noise files excluded from the corpus, so that the token budget is spent on meaningful source files.

#### Acceptance Criteria

1. WHEN a file path contains any segment equal to `.git`, `node_modules`, `dist`, `build`, `.next`, `vendor`, or `__pycache__`, THE File Filter SHALL exclude the file.
2. WHEN a file's base name equals `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, or `poetry.lock`, THE File Filter SHALL exclude the file.
3. WHEN a file's base name matches the minified pattern `*.min.*`, THE File Filter SHALL exclude the file.
4. WHEN a file's extension is one of the binary asset extensions (images, fonts, PDFs, archives, media, executables), THE File Filter SHALL exclude the file.
5. WHEN a file's size on disk exceeds 200 KB, THE File Filter SHALL exclude the file.
6. WHEN the repository contains a `.gitignore`, THE File Filter SHALL apply its rules with the `ignore` npm package and exclude every matched file.
7. WHEN a file is excluded, THE File Filter SHALL count the file in the session's skipped statistics and record its path in the Skipped Files list.

### Requirement 5: Deterministic Corpus Compilation

**User Story:** As a developer, I want a deterministic corpus compiler, so that repeated requests for the same repository state produce a byte-identical corpus prefix for Gemini implicit context caching.

#### Acceptance Criteria

1. WHEN the corpus is compiled, THE Corpus Compiler SHALL order files as: root configuration files first, then files under source directories, then all remaining files, each group sorted alphabetically by path.
2. WHEN a file is stamped into the corpus, THE Corpus Compiler SHALL emit a header line of the exact form `=== FILE: {path} ({lineCount} lines) ===` followed by every file line prefixed with `L{n}: ` where `n` is the 1-based line number zero-padded to four digits.
3. WHEN a file has zero lines, THE Corpus Compiler SHALL emit the header line with `0 lines` and no `L` lines.
4. THE Corpus Compiler SHALL be a pure function that takes the ingested files and configuration as input and returns the corpus string plus compilation metadata, with no network or filesystem access.
5. WHEN the corpus is compiled twice from the same input files in any input order, THE Corpus Compiler SHALL produce identical corpus strings.

### Requirement 6: Token Budget Enforcement

**User Story:** As a developer, I want the corpus fit within a configurable token budget, so that instructions plus corpus plus question fit a 1M-token context window with headroom.

#### Acceptance Criteria

1. THE Token Estimator SHALL compute each file's token estimate as `Math.ceil(charCount / 4)`.
2. THE System SHALL use a default Token Budget of 850,000 tokens.
3. WHERE the ingest request carries `maxTokens`, THE System SHALL use that value as the Token Budget; WHERE the request omits `maxTokens`, THE System SHALL fall back to the environment-configured budget.
4. WHEN the cumulative token estimate would exceed the Token Budget, THE Corpus Compiler SHALL include Priority Files first — entry points, root configuration files, route files, model files, and files under core source directories — then fill remaining budget with other files in deterministic order, and record every budget-dropped file in the Skipped Files list.
5. WHEN the corpus is budget-truncated, THE compiled corpus's total token estimate SHALL be less than or equal to the Token Budget.
6. THE ingest response SHALL report `estimatedTokens`, `fileCount`, `totalLines`, and `skippedCount` consistent with the compiled corpus.

### Requirement 7: Pull Request Fetching

**User Story:** As a reviewer onboarding to a PR, I want PR metadata and diffs fetched at the PR head, so that PR mode analyzes the exact proposed changes.

#### Acceptance Criteria

1. WHEN the Ingest URL is a PR URL, THE PR Fetcher SHALL fetch the PR's title, number, head SHA, base SHA, and changed-file list from the GitHub REST API.
2. WHEN the Ingest URL is a PR URL, THE PR Fetcher SHALL fetch a unified diff for every changed file.
3. WHEN the repository is ingested for a PR URL, THE Repo Ingester SHALL ingest at the PR head ref.
4. THE Session for a PR URL SHALL store the PR Diff Payload alongside the corpus.
5. IF the GitHub REST API responds 404 for the PR number, THEN THE PR Fetcher SHALL raise an HTTP Error Helper error with status 404 naming the pull request.

### Requirement 8: Session Store

**User Story:** As a developer, I want an in-memory TTL session store, so that corpus and file lookups are fast and stale sessions are reclaimed automatically.

#### Acceptance Criteria

1. THE Session Store SHALL key Sessions by a unique sessionId generated at ingestion time.
2. THE Session Store SHALL store per Session: Repository Metadata, a filesByPath map of repository files for source lookup and citation verification, the compiled corpus string, the optional PR Diff Payload, and a placeholder architecture-map field for Phase 3.
3. THE Session Store SHALL expire a Session 30 minutes after its last access by default, with the TTL configurable.
4. THE Session Store SHALL run a cleanup sweep on a 60-second interval by default, with the interval configurable, removing expired Sessions.
5. WHEN a Session is read or written, THE Session Store SHALL refresh that Session's last-access time.
6. WHEN the Session Store is stopped, THE Session Store SHALL cancel the cleanup timer.

### Requirement 9: Ingest Endpoint

**User Story:** As a user, I want to submit a repository or PR URL and receive a session, so that I can explore the codebase in the web app.

#### Acceptance Criteria

1. WHEN `POST /api/ingest` receives a body matching the Shared Contracts `IngestRequestSchema`, THE API SHALL run the ingestion pipeline and respond with HTTP 200.
2. THE ingest response body SHALL contain `sessionId`, Repository Metadata, and a stats object with `fileCount`, `totalLines`, `estimatedTokens`, `skippedCount`, and a `fileTree` array of included file paths.
3. IF the body fails `IngestRequestSchema` validation, THEN THE API SHALL respond with HTTP 400 and validation issues.
4. IF the URL Parser rejects the URL, THEN THE API SHALL respond with HTTP 400 and the parser's descriptive message.
5. IF the GitHub API signals not-found, rate-limit, or upstream failure, THEN THE API SHALL map the HTTP Error Helper status (404, 429, 502) to the response.

### Requirement 10: File Content Endpoint

**User Story:** As a user, I want to fetch a single file's content from an ingested session, so that the UI code viewer can display source with line numbers.

#### Acceptance Criteria

1. WHEN `GET /api/sessions/{sessionId}/file?path={path}` is called with a known session and a path present in filesByPath, THE API SHALL respond with HTTP 200 and a body `{ content, lineCount }`.
2. IF the sessionId is unknown to the Session Store, THEN THE API SHALL respond with HTTP 404 stating the session was not found.
3. IF the path is not present in the session's filesByPath map, THEN THE API SHALL respond with HTTP 404 stating the file was not found in the session.

### Requirement 11: Error Helper

**User Story:** As a developer, I want one HTTP error type with descriptive messages, so that all failure paths return proper status codes.

#### Acceptance Criteria

1. THE API SHALL provide an HTTP Error Helper carrying a status code and a human-readable message.
2. THE API SHALL use status 400 for malformed URLs, 404 for unknown sessions, files, repositories, or PRs, 429 for GitHub rate limits, and 502 for upstream GitHub or tarball failures.
3. WHEN the Error Handler receives an HTTP Error Helper error, THE API SHALL respond with the carried status code and message.

### Requirement 12: Verification Gate (Non-Functional)

**User Story:** As a developer, I want the ingestion engine covered by automated tests, so that Phase 2 is complete only when typecheck and tests pass.

#### Acceptance Criteria

1. WHEN `npm run typecheck` is executed at the repository root, THE System SHALL complete with zero type errors across all workspaces.
2. WHEN `npm test` is executed at the repository root, THE System SHALL complete with all tests passing in single-run mode, including unit tests for URL parsing, noise filtering, line stamping, and token-budget truncation.
