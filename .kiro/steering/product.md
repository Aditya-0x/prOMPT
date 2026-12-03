---
inclusion: always
---

# RepoLens — Product Steering

RepoLens is a Live Codebase & PR Onboarding Agent powered by the Google Gemini API long context window. Its purpose is to let any developer understand an unfamiliar repository or pull request in minutes instead of days.

## Core Workflow

1. The user submits a **public GitHub repository URL** or a **GitHub Pull Request URL**.
2. The backend clones/downloads the repository and ingests the **entire codebase** into a deterministic, line-numbered corpus.
3. The corpus is sent to Gemini's long context window (system instructions + sorted corpus first, user question last) for analysis.
4. Results are rendered as interactive outputs in the web app (see below).

The corpus must be deterministic: same repository state always produces the same corpus ordering, so responses are reproducible and citations are stable.

## Product Outputs

The product must deliver these four capabilities:

### (a) Interactive Architecture Map

- A visual, zoomable/pannable graph of the codebase's modules.
- **Clickable nodes** representing modules/packages/components and **dependency edges** between them.
- Selecting a node reveals details about that module (files, responsibilities, dependents).

### (b) Module-to-Module Connection Explorer

- A dedicated view where the user picks two modules and sees exactly how they connect: which files import which, in what direction, and through which interfaces.

### (c) "Where do I implement feature X?" Q&A

- A natural-language Q&A interface over the ingested codebase.
- Every answer must include **exact, verified citations** in the form `file:startLine-endLine`.
- Citations are validated against the ingested repository index before being shown to the user (see verification.md).

### (d) PR Onboarding Mode

- Given a PR URL, RepoLens shows the **blast radius** of the PR: every module, file, and dependency affected by the changed files.
- It also summarizes the **architectural impact**: what layers are touched, what contracts or interfaces change, and what areas of the codebase a reviewer should understand first.

## Scope Rules

- Only **public** GitHub repositories and PRs are supported for ingestion.
- RepoLens is read-only: it never pushes, comments, or modifies the analyzed repository.
- All AI-generated structural answers are grounded in the ingested corpus; nothing is inferred from the model's general knowledge without a citation.
