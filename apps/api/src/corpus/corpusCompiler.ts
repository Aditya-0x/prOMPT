import type { RepoFile } from "../shared/schemas.js";
import { stampFile } from "./lineStamp.js";

export const DEFAULT_MAX_TOKENS = 850_000;

export interface CompilerInput {
  files: RepoFile[];
  maxTokens: number;
}

export interface CompilerStats {
  fileCount: number;
  totalLines: number;
  estimatedTokens: number;
  skippedCount: number;
}

export interface CompilerOutput {
  corpus: string;
  includedFiles: string[];
  skippedFiles: string[];
  stats: CompilerStats;
}

const ROOT_CONFIG_BASES: readonly string[] = [
  "package.json", "readme", "license", "contributing", "changelog",
  ".gitignore", ".dockerignore", ".env.example", ".editorconfig",
  ".npmrc", ".nvmrc", "tsconfig", "jsconfig", "vitest.config", "jest.config",
  "vite.config", "next.config", "nuxt.config", "tailwind.config", "svelte.config",
  "eslint", "biome", "prettier", "turbo.json", "pnpm-workspace",
];

const ROOT_CONFIG_EXTENSIONS = new Set(["yml", "yaml", "toml"]);

const SOURCE_DIRS = new Set([
  "src", "lib", "app", "server", "api", "packages", "internal", "cmd",
]);

function depth(path: string): number {
  return path.split("/").filter((s) => s.length > 0).length - 1;
}

function isRootConfig(path: string): boolean {
  if (depth(path) !== 0) return false;
  const base = (path.split("/").pop() ?? "").toLowerCase();
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot + 1) : "";
  if (ROOT_CONFIG_EXTENSIONS.has(ext)) return true;
  return ROOT_CONFIG_BASES.some(
    (candidate) => base === candidate || base.startsWith(`${candidate}.`),
  );
}

function isSourceDir(path: string): boolean {
  const segments = path.split("/");
  if (segments.length === 1) return false;
  const first = segments[0];
  if (SOURCE_DIRS.has(first)) return true;
  // src/ nested at depth <= 2, e.g. packages/shared/src/...
  return depth(path) <= 2 && segments.includes("src");
}

/** Core file priority: entry points, routes, models — included first under budget. */
function isCoreFile(path: string): boolean {
  const base = (path.split("/").pop() ?? "").toLowerCase();
  const stem = base.replace(/\.[^.]+$/, "");
  if (stem === "index" || stem === "main" || stem === "app" || stem === "server") return true;
  return path.split("/").some((segment) => segment === "routes" || segment === "models" || segment === "controllers");
}

export function orderFiles(files: RepoFile[]): RepoFile[] {
  const groups: [RepoFile[], RepoFile[], RepoFile[]] = [[], [], []];
  for (const file of files) {
    if (isRootConfig(file.path)) groups[0].push(file);
    else if (isSourceDir(file.path)) groups[1].push(file);
    else groups[2].push(file);
  }
  const byPath = (a: RepoFile, b: RepoFile) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  for (const group of groups) group.sort(byPath);
  return [...groups[0], ...groups[1], ...groups[2]];
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Compile a deterministic, line-numbered corpus from repo files under a
 * token budget. Priority files (root configs, then source-dir files, with
 * entry points/routes/models first inside each group) are consumed before
 * the rest. A file that would exceed the remaining budget is skipped with
 * a "budget:" prefix in skippedFiles. The compiled corpus's own token
 * estimate never exceeds maxTokens.
 */
export function compileCorpus(input: CompilerInput): CompilerOutput {
  const ordered = orderFiles(input.files);
  const coreFirst: RepoFile[] = [];
  const rest: RepoFile[] = [];
  for (const file of ordered) {
    (isCoreFile(file.path) ? coreFirst : rest).push(file);
  }

  const included: string[] = [];
  const skipped: string[] = [];
  let corpus = "";
  let totalLines = 0;

  let remaining = input.maxTokens * 4; // budget expressed in characters

  const emit = (file: RepoFile): boolean => {
    const block = stampFile(file.path, file.content);
    const cost = block.length + 2; // +2 for the joining blank line
    if (cost > remaining) return false;
    corpus = corpus.length === 0 ? block : `${corpus}\n\n${block}`;
    remaining -= cost;
    included.push(file.path);
    totalLines += file.lineCount;
    return true;
  };

  // Pass 1: core files (entry points, routes, models, configs, source dirs).
  for (const file of coreFirst) {
    if (!emit(file)) {
      // Continue looking for smaller files that still fit.
      continue;
    }
  }
  // Pass 2: everything else, first-fit.
  for (const file of rest) {
    if (!emit(file)) {
      continue;
    }
  }

  // Any file never emitted is recorded as a budget skip.
  const includedSet = new Set(included);
  for (const file of ordered) {
    if (!includedSet.has(file.path)) {
      skipped.push(`budget:${file.path}`);
    }
  }

  return {
    corpus,
    includedFiles: included,
    skippedFiles: skipped,
    stats: {
      fileCount: included.length,
      totalLines,
      estimatedTokens: estimateTokens(corpus),
      skippedCount: skipped.length,
    },
  };
}