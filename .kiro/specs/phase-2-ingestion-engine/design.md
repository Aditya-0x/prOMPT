# Design Document — Phase 2: GitHub Repository & PR Ingestion Engine

## Overview

The ingestion engine turns a GitHub URL into a grounded, deterministic session. The pipeline is: **parse URL → fetch metadata (and PR data, when applicable) → download tarball → extract to temp dir → noise-filter files → compile deterministic corpus under a token budget → store session → respond**. All GitHub I/O lives in two services (`repoIngester`, `prFetcher`) behind a thin shared HTTP client; all corpus logic (filtering, ordering, stamping, budgeting) lives in pure, unit-testable modules with no network or filesystem access.

New API-only dependency: `ignore@^7.0.17` (latest published version). The `tar@^7` dependency already exists in `apps/api`.

## Architecture

```mermaid
flowchart TD
    subgraph API["apps/api"]
        R["routes/ingest.ts<br/>POST /api/ingest"] --> S["services/githubUrlParser.ts"]
        R --> I["services/repoIngester.ts"]
        R --> P["services/prFetcher.ts"]
        R --> ST["store/sessionStore.ts"]
        F["routes/sessions.ts<br/>GET /api/sessions/:id/file"] --> ST
        I --> GH["GitHub REST API (fetch wrapper)"]
        I --> T["tar.x extraction (os.tmpdir)"]
        I --> C["corpus/compile (pure)"]
        C --> FL["corpus/filter (pure)"]
        C --> OR["corpus/order (pure)"]
        C --> BU["corpus/budget (pure)"]
        S --> S
    end
    SH["packages/shared<br/>IngestRequestSchema, RepoFile"] --> R
```

Module layout (all under `apps/api/src`):

```
services/githubUrlParser.ts   — pure URL parsing + rejection errors
services/repoIngester.ts      — metadata fetch, tarball download/extract, orchestration
services/prFetcher.ts         — PR metadata, SHAs, changed files, unified diffs
services/githubClient.ts      — fetch wrapper: base URL, headers, auth, error mapping
services/httpError.ts         — HttpError class + helpers (400/404/429/502)
corpus/fileFilter.ts          — pure noise-filter predicate (dirs, locks, min, binary, size, gitignore rules)
corpus/corpusCompiler.ts      — pure: order, stamp, budget, stats
corpus/lineStamp.ts           — pure: line stamping format (used by compiler)
store/sessionStore.ts         — TTL store, cleanup timer, filesByPath map
routes/ingest.ts              — POST /api/ingest
routes/sessions.ts            — GET /api/sessions/:sessionId/file
```

`corpus/*` and `githubUrlParser` are pure and import nothing but `@repo-lens/shared`, `zod`, and `ignore`. `repoIngester` orchestrates the impure edges (network, disk) and feeds pure functions.

## Components and Interfaces

### githubUrlParser.ts

```ts
import type { ParsedGitHubUrl } from "./githubUrlParser.js";

export interface ParsedRepoUrl {
  type: "repo";
  owner: string;
  repo: string;
  branch?: string;
}
export interface ParsedPrUrl {
  type: "pr";
  owner: string;
  repo: string;
  prNumber: number;
}
export type ParsedGitHubUrl = ParsedRepoUrl | ParsedPrUrl;

/** Parses a GitHub URL. Throws HttpError(400) with a message naming the offending element on invalid input. */
export function parseGitHubUrl(rawUrl: string): ParsedGitHubUrl;
```

Grammar accepted: `https://github.com/{owner}/{repo}`, `.../{repo}/tree/{branch...}`, `.../{repo}/pull/{n}`, each with optional trailing slash. Anything else (wrong host, missing segments, `pull/abc`, `pull/0`, extra segments like `/pull/123/files`) is rejected with a message that names the first unsupported segment. `www.github.com` is normalized to `github.com`; `git@` SSH form is rejected (not https).

### githubClient.ts

```ts
export interface GitHubClientConfig {
  token?: string;       // from GITHUB_TOKEN
  baseUrl: string;      // default https://api.github.com
}
export async function githubFetch(
  path: string,
  config: GitHubClientConfig,
  init?: RequestInit,
): Promise<Response>;
```

Every request sends `User-Agent: repo-lens` and `Accept: application/vnd.github+json`, plus `Authorization: Bearer {token}` when configured. Non-2xx mapping: 404 → HttpError(404), 429 or 403-with-`x-ratelimit-remaining: 0` → HttpError(429), other → HttpError(502). Network exceptions → HttpError(502).

### httpError.ts

```ts
export class HttpError extends Error {
  constructor(public readonly status: 400 | 404 | 429 | 502, message: string) { super(message); }
}
export const badRequest = (msg: string) => new HttpError(400, msg);
export const notFound = (msg: string) => new HttpError(404, msg);
export const rateLimited = (msg: string) => new HttpError(429, msg);
export const upstream = (msg: string) => new HttpError(502, msg);
```

The existing Express `errorHandler` is extended to check `err instanceof HttpError` and emit its status/message before the Zod and generic branches.

### fileFilter.ts (pure)

```ts
import type { RepoFile } from "@repo-lens/shared";

export interface FilterCandidate {
  path: string;        // repo-relative, posix separators
  sizeBytes: number;   // size on disk (or from tar entry header)
  isDirectory: boolean;
}
export interface FilterRules {
  maxFileBytes: number;            // default 200 * 1024
  gitignorePatterns: string[];     // lines of the repo's .gitignore
}
export function buildGitignoreMatcher(patterns: string[]): (path: string) => boolean; // wraps `ignore`
export function shouldIncludeFile(candidate: FilterCandidate, rules: FilterRules): boolean;
```

Noise rules (all must pass to include):
- Path contains any segment in `{".git", "node_modules", "dist", "build", ".next", "vendor", "__pycache__"}`.
- Base name not in `{"package-lock.json", "yarn.lock", "pnpm-lock.yaml", "poetry.lock"}`.
- Base name does not match `*.min.*`.
- Extension not in the binary set: `png jpg jpeg gif webp svg ico bmp pdf zip gz tar 7z rar woff woff2 ttf otf eot mp3 mp4 webm mov avi exe dll so dylib bin class jar wasm psd sketch` (case-insensitive).
- `sizeBytes <= 200 * 1024`.
- Not matched by the gitignore matcher.

### corpusCompiler.ts (pure)

```ts
export interface CompilerInput {
  files: RepoFile[];             // path, content, language, lineCount, charCount, estimatedTokens
  maxTokens: number;             // resolved budget
}
export interface CompilerOutput {
  corpus: string;                // deterministic, cache-friendly prefix
  includedFiles: string[];       // ordered list of paths
  skippedFiles: string[];        // noise + budget-dropped paths (with reason prefix, e.g. "budget:src/big.ts")
  stats: {
    fileCount: number;
    totalLines: number;
    estimatedTokens: number;    // ceil(corpus.length / 4)
    skippedCount: number;
  };
}
export function compileCorpus(input: CompilerInput): CompilerOutput;
```

**Ordering.** Three priority groups, each sorted by path with plain string comparison:
1. **Group 0 — root config files**: files at repo root whose base name matches a config allow-list (`package.json`, `tsconfig*.json`, `vite.config.*`, `readme*`, `license*`, `dockerfile*`, `*.toml`, `*.yml`, `*.yaml`, `.gitignore`, `jest.config.*`, `vitest.config.*`, `eslint*`, `biome*`, `next.config.*`, `nuxt.config.*`, `tailwind.config.*`, `.env.example`).
2. **Group 1 — source files**: any path whose first segment (or `src/` anywhere at depth ≤ 2) starts with `src`, `lib`, `app`, `server`, `api`, `packages`, `internal`, or `cmd`.
3. **Group 2 — everything else**, alphabetically.

Within the budget pass, higher-priority "core" files (entry points like `index.*`/`main.*`, `routes/`, `models/` path fragments) are consumed before the rest of their group. If a single file alone exceeds the remaining budget, it is skipped (recorded as `budget:path`) and the walk continues with smaller files; the corpus never exceeds `maxTokens`.

**Stamping.** Each file is emitted as:

```
=== FILE: path/to/file.ts (120 lines) ===
L0001: <line 1 content>
L0002: <line 2 content>
```

Line numbers are 1-based, zero-padded to 4 digits (`L0042:`), files with 5+ digits of lines fall back to natural width (no truncation of digits). Empty file → header with `(0 lines)` and no `L` lines. Files are joined with a blank line between entries.

**Token estimate.** Per file: `Math.ceil(content.length / 4)`. Corpus total: `Math.ceil(corpus.length / 4)`.

**Budget resolution.** `maxTokens` from request → env `MAX_CORPUS_TOKENS` → default `850_000`.

### repoIngester.ts (impure orchestrator)

```ts
export interface RepoMetadata {
  owner: string; repo: string; defaultBranch: string;
  description: string | null; language: string | null;
  stars: number; forks: number; pushedAt: string; headSha: string;
}
export interface IngestionResult {
  metadata: RepoMetadata;
  filesByPath: Map<string, RepoFile>;
  corpus: string;
  stats: { fileCount: number; totalLines: number; estimatedTokens: number; skippedCount: number };
  fileTree: string[];
  pr?: PrDiffPayload;
}
export async function ingestRepository(parsed: ParsedGitHubUrl, opts: { branch?: string; maxTokens?: number }): Promise<IngestionResult>;
```

Steps: resolve ref (explicit branch, default branch, or PR head) → `GET /repos/{owner}/{repo}` for metadata + default branch → `GET /repos/{owner}/{repo}/commits/{ref}` for head SHA → download tarball as arraybuffer → `fs.mkdtemp(path.join(os.tmpdir(), "repolens-"))` → `tar.x({ cwd: tempDir, strip: 0 })` piped from the buffer → walk the temp dir, stripping the `{owner}-{repo}-{sha}/` prefix from each entry path → read `.gitignore` (root) into patterns → build `FilterCandidate`s → filter (pure) → read contents of included files into `RepoFile`s (language inferred from extension) → `compileCorpus` (pure) → `rm -rf` tempDir in a `finally`.

Language map (extension → language name): `ts→TypeScript`, `tsx→TypeScript (JSX)`, `js→JavaScript`, `jsx→JavaScript (JSX)`, `py→Python`, `go→Go`, `rs→Rust`, `java→Java`, `rb→Ruby`, `php→PHP`, `cs→C#`, `cpp/cc→C++`, `c→C`, `json→JSON`, `md→Markdown`, `yml/yaml→YAML`, `css→CSS`, `html→HTML`, `sql→SQL`, default `Text`.

### prFetcher.ts

```ts
export interface PrDiffPayload {
  prNumber: number;
  title: string;
  headSha: string;
  baseSha: string;
  changedFiles: string[];
  diffs: Record<string, string>; // path → unified diff
}
export async function fetchPrData(owner: string, repo: string, prNumber: number, config: GitHubClientConfig): Promise<PrDiffPayload>;
```

`GET /repos/{owner}/{repo}/pulls/{n}` gives title, head/base SHAs, and `head.ref` (used by repoIngester as the ingestion ref). Changed files and per-file unified diffs come from the `.diff` media type on the PR endpoint (single request, `Accept: application/vnd.github.v3.diff`) and are split per file; alternatively `GET /repos/{owner}/{repo}/pulls/{n}/files` for the list. 404 on the PR endpoint → `notFound` naming the PR.

### sessionStore.ts

```ts
export interface Session {
  sessionId: string;
  metadata: RepoMetadata;
  filesByPath: Map<string, RepoFile>;
  corpus: string;
  pr?: PrDiffPayload;
  architectureMap: ArchitectureMap | null;   // placeholder for Phase 3
  createdAt: number;
  lastAccessedAt: number;
}
export interface SessionStoreOptions {
  ttlMs?: number;        // default 30 * 60_000
  sweepIntervalMs?: number; // default 60_000
}
export class SessionStore {
  constructor(opts?: SessionStoreOptions);
  create(session: Omit<Session, "sessionId" | "createdAt" | "lastAccessedAt">): string;
  get(sessionId: string): Session | undefined;  // refreshes lastAccessedAt
  has(sessionId: string): boolean;
  stop(): void;  // clears the sweep timer
}
```

SessionId: `crypto.randomUUID()`. The sweep timer (`setInterval`, unref'd) deletes sessions with `Date.now() - lastAccessedAt > ttlMs`. A singleton instance is exported for the routes; `stop()` is registered on process shutdown.

### Routes

`routes/ingest.ts`:

- `POST /api/ingest` — body validated with `IngestRequestSchema.parse` (ZodError → 400 via existing handler). Pipeline: `parseGitHubUrl` (HttpError 400) → if PR: `fetchPrData` then `ingestRepository` at PR head; else `ingestRepository` → `sessionStore.create(...)` → 200 with `{ sessionId, repo: metadata, pr?, stats, fileTree }`.

`routes/sessions.ts`:

- `GET /api/sessions/:sessionId/file?path=...` — unknown session → `notFound` (404, "session not found"); unknown path → 404 "file not found in session"; hit → `{ content, lineCount }`. Path is decoded and normalized to repo-relative posix form before lookup; traversal attempts (`..`) yield 400.

Both routers mount in `app.ts` before `errorHandler`, which gains an `HttpError` branch.

## Data Models

No new shared schemas are strictly required for Phase 2 responses (they are API-internal), but the ingest/file response shapes are defined in `packages/shared` for contract reuse by the Phase 2/3 web UI:

- `IngestResponseSchema`: `{ sessionId, repo: RepoMetadataSchema, pr?: PrDiffSchema, stats: { fileCount, totalLines, estimatedTokens, skippedCount }, fileTree: string[] }`
- `RepoMetadataSchema`: `{ owner, repo, defaultBranch, description: string | null, language: string | null, stars, forks, pushedAt, headSha }`
- `PrDiffSchema`: `{ prNumber, title, headSha, baseSha, changedFiles, diffs: Record<string, string> }`
- `FileContentResponseSchema`: `{ content, lineCount }`

`RepoFile` from Phase 1 is reused verbatim as the filesByPath entry type.

## Error Handling

| Failure | Status | Message shape |
|---|---|---|
| Malformed URL (host/segments/PR number) | 400 | "Unsupported host: {host}" / "Missing owner or repo segment" / "Invalid pull request number: {n}" / "Unsupported path segment: {seg}" |
| Body fails IngestRequestSchema | 400 | Zod issues (existing handler) |
| Unknown session / file / repo / PR | 404 | "Session {id} not found" / "File {path} not found in session" / "Repository {owner}/{repo} not found" / "Pull request #{n} not found" |
| GitHub rate limit (429, or 403 with 0 remaining) | 429 | "GitHub API rate limit exceeded; set GITHUB_TOKEN for higher limits" |
| Other upstream failure, tarball error, network exception | 502 | "Upstream GitHub error ({status})" / "Failed to download tarball" / "Failed to extract tarball" |

All GitHub fetches go through `githubFetch`, so mapping is centralized. The temp directory is always cleaned in `finally`.

## Correctness Properties

### Property 1: URL parse round trip

*For any* URL constructed as `https://github.com/{owner}/{repo}` (optionally `/tree/{branch}`, optionally `/pull/{n}`, optional trailing slash) from arbitrary valid owner, repo, and branch identifiers, `parseGitHubUrl` SHALL return a Parsed GitHub Url whose owner, repo, branch (when present), and prNumber (when present) are exactly the constructed values, and whose type is `"pr"` exactly when a pull number was present.

**Validates: Requirements 1.1, 1.2, 1.3**

### Property 2: URL parse rejection

*For any* URL that is not an https URL on `github.com` with the accepted grammar — including non-github hosts, missing owner or repo, non-numeric or non-positive pull numbers, and supported-path extra segments — `parseGitHubUrl` SHALL throw an HttpError with status 400 whose message names the offending host, segment, or number.

**Validates: Requirements 1.4, 1.5, 1.6, 1.7**

### Property 3: Noise filter is the conjunction of its rules

*For any* candidate file with arbitrary path, base name, extension, and size, and any gitignore pattern set, `shouldIncludeFile` SHALL return true if and only if every rule passes: no noise directory segment, no lockfile name, no `*.min.*` pattern, no binary extension, size at or below `maxFileBytes`, and no gitignore match. Size exactly `maxFileBytes` is included; one byte above is excluded.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6**

### Property 4: Skipped and included partition the input

*For any* set of candidate files and filter rules, the set of included paths and the set of recorded skipped paths SHALL be disjoint, and their union SHALL equal the input path set, and `skippedCount` SHALL equal the recorded skipped set's size.

**Validates: Requirements 4.7, 6.6**

### Property 5: Corpus compilation is order-independent and deterministic

*For any* multiset of RepoFiles, compiling the corpus from any permutation of the input array SHALL produce a byte-identical corpus string, and the included-file order SHALL be: root config files first, then source-directory files, then remaining files, each group sorted alphabetically by path.

**Validates: Requirements 5.1, 5.4, 5.5**

### Property 6: Line stamping format is exact

*For any* file content, the stamped block SHALL begin with a line matching `=== FILE: {path} ({n} lines) ===` where `n` equals the content's line count, and every content line SHALL appear in order prefixed by `L{lineNumber}: ` with the line number 1-based and zero-padded to at least 4 digits, and no other lines SHALL appear in the block. Empty content yields a header declaring 0 lines and no L lines.

**Validates: Requirements 5.2, 5.3**

### Property 7: Token estimates are chars/4 rounded up

*For any* string, the token estimate SHALL equal `Math.ceil(length / 4)`, for both individual file contents and the full compiled corpus.

**Validates: Requirements 6.1, 6.6**

### Property 8: Budget truncation respects the cap and priorities

*For any* set of RepoFiles and any positive token budget such that the priority files (root configs, entry points, route/model files, and core-source files) alone fit the budget, the compiled corpus's total token estimate SHALL be less than or equal to the budget, all priority files SHALL be included, and every file excluded due to the budget SHALL appear in the skipped list with a `budget:` reason.

**Validates: Requirements 6.4, 6.5**

## Testing Strategy

- **Property tests** (vitest + fast-check, new dev dependency in `apps/api`) for Properties 1–8: URL round trip/rejection, filter conjunction, partition invariant, compile confluence, stamping format, token estimate, budget truncation. ≥100 runs each.
- **Example-based unit tests**: 200 KB boundary (exactly at, one over), empty-file stamping, zero-line file, language inference, HttpError status mapping, budget resolution order (request > env > default).
- **Integration tests**: `githubClient` error mapping against a mocked `fetch` (404/403-with-zero-remaining/429/500/network-throw); tarball extraction with a locally built fixture tarball including a root prefix; `POST /api/ingest` and `GET /api/sessions/:id/file` against a supertest-style app with a mocked ingester (200, 400 validation, 400 parse, 404 session, 404 file, 429, 502); session TTL expiry/refresh/cleanup with vi.useFakeTimers.
- **Gate**: `npm run typecheck` and `npm test` (single-run) at the root must pass.
