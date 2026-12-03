# Requirements Document

## Introduction

Phase 1 of RepoLens initializes the monorepo scaffold and shared type contracts. It delivers a working npm-workspaces monorepo (`apps/web`, `apps/api`, `packages/shared`), a root script suite, a `.env.example` template, Zod schemas for all API contracts with inferred TypeScript types, a minimal Express API shell with a health endpoint, and a minimal Vite + React 19 + Tailwind CSS v4 web shell that consumes the health endpoint. This phase produces no AI or ingestion functionality; it establishes the structural and contractual foundation that later phases build on.

## Glossary

- **System**: The RepoLens monorepo, comprising the root workspace configuration, `apps/web`, `apps/api`, and `packages/shared`.
- **Workspace**: A single npm-workspaces package (`apps/web`, `apps/api`, or `packages/shared`).
- **Shared Contracts Module**: The `packages/shared` workspace exporting Zod schemas and inferred TypeScript types.
- **API**: The Express-based backend application in `apps/api`.
- **Web**: The Vite + React frontend application in `apps/web`.
- **Ingest Request**: A user-supplied URL identifying a public GitHub repository or GitHub pull request to be analyzed.
- **Citation**: A reference to a specific file and line range in an analyzed repository, in the form `filePath:startLine-endLine`.
- **Health Payload**: The JSON response body returned by the API's health endpoint.
- **Verification Gate**: The command sequence `npm install`, `npm run typecheck`, `npm test`, and startup of both the API and Web applications.

## Requirements

### Requirement 1: Monorepo Setup

**User Story:** As a developer, I want a single npm-workspaces monorepo with unified root scripts, so that I can develop, build, typecheck, and test all applications from the root with one command set.

#### Acceptance Criteria

1. THE System SHALL define the workspaces `apps/web`, `apps/api`, and `packages/shared` in the root package.json.
2. THE System SHALL provide a root `dev` script that runs the API and the Web application concurrently.
3. THE System SHALL provide a root `build` script that builds all workspaces.
4. THE System SHALL provide a root `typecheck` script that runs TypeScript type checking across all workspaces.
5. THE System SHALL provide a root `test` script that runs tests for all workspaces in single-run mode.
6. WHEN a new workspace-local dependency is needed by both applications, THE System SHALL source shared schemas and types from the Shared Contracts Module, and neither `apps/web` nor `apps/api` SHALL import from the other.

### Requirement 2: Environment Template

**User Story:** As a developer, I want a committed `.env.example` listing every environment variable with safe placeholder values, so that I can configure the project without hardcoding secrets.

#### Acceptance Criteria

1. THE System SHALL provide a `.env.example` containing `GEMINI_API_KEY` with an empty value.
2. THE System SHALL provide a `.env.example` containing `GEMINI_MODEL` with the default value `gemini-2.5-pro`.
3. THE System SHALL provide a `.env.example` containing `GITHUB_TOKEN` with an empty value, documented as optional for higher GitHub API rate limits.
4. THE System SHALL provide a `.env.example` containing `PORT` with the default value `4000`.
5. THE System SHALL provide a `.env.example` containing `VITE_API_URL` with the default value `http://localhost:4000`.
6. WHEN the `.env` file exists in the repository, THE System SHALL exclude the `.env` file from version control while keeping `.env.example` committed.

### Requirement 3: Shared Contracts — Ingest Request

**User Story:** As a developer, I want a Zod schema for ingest requests that accepts valid repository and pull request URLs, so that only analyzable GitHub URLs reach the backend.

#### Acceptance Criteria

1. THE Shared Contracts Module SHALL export `IngestRequestSchema` with fields `url: string`, `branch?: string`, and `maxTokens?: number`.
2. WHEN the `url` matches a public GitHub repository URL of the form `https://github.com/owner/repo`, THE `IngestRequestSchema` SHALL accept the input.
3. WHEN the `url` matches a GitHub pull request URL of the form `https://github.com/owner/repo/pull/123`, THE `IngestRequestSchema` SHALL accept the input.
4. IF the `url` does not match a GitHub repository URL or a GitHub pull request URL, THEN THE `IngestRequestSchema` SHALL reject the input.
5. THE Shared Contracts Module SHALL export the inferred TypeScript type `IngestRequest` derived from `IngestRequestSchema`.

### Requirement 4: Shared Contracts — Repository File

**User Story:** As a developer, I want a Zod schema describing an ingested repository file, so that corpus entries have a consistent shape across the API and the Web application.

#### Acceptance Criteria

1. THE Shared Contracts Module SHALL export `RepoFileSchema` with fields `path`, `language`, `lineCount`, `charCount`, `estimatedTokens`, and `content`.
2. THE Shared Contracts Module SHALL export the inferred TypeScript type `RepoFile` derived from `RepoFileSchema`.

### Requirement 5: Shared Contracts — Architecture Map

**User Story:** As a developer, I want Zod schemas for the architecture map graph, so that the interactive architecture view has a validated, typed contract for nodes, edges, and the overall map.

#### Acceptance Criteria

1. THE Shared Contracts Module SHALL export `ArchitectureNodeSchema` with fields `id`, `label`, `layer` constrained to the values `frontend`, `backend`, `data`, `infra`, `shared`, or `external`, `summary`, `files: string[]`, and `keyExports: string[]`.
2. THE Shared Contracts Module SHALL export `ArchitectureEdgeSchema` with fields `id`, `source`, `target`, `relationship`, `dataFlow`, and `evidence: Citation[]`.
3. THE Shared Contracts Module SHALL export `ArchitectureMapSchema` with fields `repoSummary`, `techStack: string[]`, `entryPoints: Citation[]`, `nodes`, and `edges`.
4. THE Shared Contracts Module SHALL export the inferred TypeScript types `ArchitectureNode`, `ArchitectureEdge`, and `ArchitectureMap` derived from the corresponding schemas.

### Requirement 6: Shared Contracts — Citation

**User Story:** As a developer, I want a Zod schema for citations, so that every reference to repository code is structurally uniform and can be validated before display.

#### Acceptance Criteria

1. THE Shared Contracts Module SHALL export `CitationSchema` with fields `filePath`, `startLine`, `endLine`, `symbol?`, `reason`, and `verified?`.
2. THE Shared Contracts Module SHALL export the inferred TypeScript type `Citation` derived from `CitationSchema`.
3. WHEN `startLine` and `endLine` are provided, THE `CitationSchema` SHALL accept only positive integer line numbers with `startLine` less than or equal to `endLine`.

### Requirement 7: Shared Contracts — Implementation Query Response

**User Story:** As a developer, I want a Zod schema for "where do I implement feature X" answers, so that implementation guidance with citations has a validated contract.

#### Acceptance Criteria

1. THE Shared Contracts Module SHALL export `ImplementQueryResponseSchema` with fields `directAnswer`, `affectedModules: string[]`, `implementationSteps`, and `edgeCases: string[]`.
2. THE `implementationSteps` entries in `ImplementQueryResponseSchema` SHALL contain `stepNumber`, `title`, `description`, and `targetCitations: Citation[]`.
3. THE Shared Contracts Module SHALL export the inferred TypeScript type `ImplementQueryResponse` derived from `ImplementQueryResponseSchema`.

### Requirement 8: Shared Contracts — PR Analysis

**User Story:** As a developer, I want a Zod schema for pull request analyses, so that PR onboarding output including blast radius and walkthrough steps has a validated contract.

#### Acceptance Criteria

1. THE Shared Contracts Module SHALL export `PrAnalysisSchema` with fields `prNumber`, `title`, `summary`, `changedFiles: string[]`, `affectedNodeIds: string[]`, `blastRadius` constrained to the values `low`, `medium`, or `high`, `architecturalImpact`, and `walkthroughSteps`.
2. THE `walkthroughSteps` entries in `PrAnalysisSchema` SHALL contain `title`, `explanation`, and `citation: Citation`.
3. THE Shared Contracts Module SHALL export the inferred TypeScript type `PrAnalysis` derived from `PrAnalysisSchema`.

### Requirement 9: Shared Contracts — Health Payload

**User Story:** As a developer, I want a shared Zod schema for the API health response, so that the health status contract is validated identically on the backend and the frontend.

#### Acceptance Criteria

1. THE Shared Contracts Module SHALL export a health-status schema covering the Health Payload returned by the API health endpoint.
2. THE Shared Contracts Module SHALL export the inferred TypeScript type for the Health Payload derived from the health-status schema.

### Requirement 10: API Shell

**User Story:** As a developer, I want a minimal Express server with a health endpoint, so that the backend skeleton runs and demonstrates validated API responses.

#### Acceptance Criteria

1. THE API SHALL run on Node.js 22 or later with TypeScript, executed with `tsx`, using Express and `zod`.
2. THE API SHALL expose `GET /api/health` returning a JSON Health Payload validated against the shared health-status schema.
3. WHEN the API receives a request to `GET /api/health`, THE API SHALL respond with HTTP status 200.
4. THE API SHALL read its listening port from the `PORT` environment variable, defaulting to `4000`.

### Requirement 11: Web Shell

**User Story:** As a developer, I want a minimal Vite + React 19 + Tailwind CSS v4 frontend that pings the health endpoint on load, so that the frontend skeleton runs and demonstrates consumption of shared contracts.

#### Acceptance Criteria

1. THE Web application SHALL be built with Vite, React 19, TypeScript, and Tailwind CSS v4.
2. WHEN the Web application loads, THE Web application SHALL request `/api/health` from the API and display the returned result.
3. IF the request to `/api/health` fails, THEN THE Web application SHALL display an error state without crashing.
4. THE Web application SHALL obtain the API base URL from the `VITE_API_URL` environment variable.

### Requirement 12: Type Safety (Non-Functional)

**User Story:** As a developer, I want strict TypeScript in every workspace, so that the scaffold prevents type errors from the start.

#### Acceptance Criteria

1. THE System SHALL enable `strict: true` in every workspace's TypeScript configuration.
2. THE System SHALL use no `any` types in workspace source code, preferring `unknown` with narrowing or inferred types.

### Requirement 13: Verification Gate (Non-Functional)

**User Story:** As a developer, I want a verifiable gate for the scaffold, so that Phase 1 is complete only when the monorepo installs, typechecks, tests, and starts cleanly.

#### Acceptance Criteria

1. WHEN `npm install` is executed at the repository root, THE System SHALL install all workspace dependencies without errors.
2. WHEN `npm run typecheck` is executed at the repository root, THE System SHALL complete with zero type errors across all workspaces.
3. WHEN `npm test` is executed at the repository root, THE System SHALL complete with all tests passing in single-run mode.
4. WHEN the root `dev` script is executed, THE API and the Web application SHALL both start without errors.

### Requirement 14: Secrets Management (Non-Functional)

**User Story:** As a developer, I want secrets handled exclusively through environment files, so that no credentials enter source control.

#### Acceptance Criteria

1. THE System SHALL read the Gemini API key only from the `GEMINI_API_KEY` environment variable.
2. THE System SHALL read the model identifier only from the `GEMINI_MODEL` environment variable, defaulting to `gemini-2.5-pro`.
3. IF a GitHub token is configured, THEN THE System SHALL read the token only from the `GITHUB_TOKEN` environment variable.
4. THE System SHALL keep `.env` out of version control and `.env.example` in version control, synchronized with every environment variable the System reads.
