import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import * as tar from "tar";
import type {
  IngestSseStageEvent,
  PrDiff,
  RepoFile,
  RepoMetadata,
} from "../shared/schemas.js";
import { badRequest, HttpError, notFound, upstream } from "./httpError.js";
import { githubFetch, type GitHubClientConfig } from "./githubClient.js";
import { fetchPrData } from "./prFetcher.js";
import {
  fetchPrDataViaPublicGit,
  fetchRepoMetaViaGit,
  fetchTarballViaArchive,
} from "./githubPublicFallback.js";
import type { ParsedGitHubUrl } from "./githubUrlParser.js";
import {
  shouldIncludeFile,
  defaultFilterRules,
  type FilterCandidate,
} from "../corpus/fileFilter.js";
import { compileCorpus, DEFAULT_MAX_TOKENS, type CompilerStats } from "../corpus/corpusCompiler.js";

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  ts: "TypeScript", tsx: "TypeScript (JSX)", js: "JavaScript", jsx: "JavaScript (JSX)",
  mjs: "JavaScript", cjs: "JavaScript", py: "Python", go: "Go", rs: "Rust", java: "Java",
  rb: "Ruby", php: "PHP", cs: "C#", cpp: "C++", cc: "C++", c: "C", h: "C",
  json: "JSON", md: "Markdown", yml: "YAML", yaml: "YAML", toml: "TOML",
  css: "CSS", scss: "SCSS", html: "HTML", sql: "SQL", sh: "Shell",
  vue: "Vue", svelte: "Svelte",
};

function inferLanguage(filePath: string): string {
  const base = filePath.split("/").pop() ?? "";
  if (base === "Dockerfile" || base.startsWith("Dockerfile.")) return "Docker";
  if (base === "Makefile") return "Make";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "Text";
  return LANGUAGE_BY_EXTENSION[base.slice(dot + 1).toLowerCase()] ?? "Text";
}

async function walk(dir: string, prefix = ""): Promise<FilterCandidate[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const out: FilterCandidate[] = [];
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await walk(absolute, relative)));
    } else {
      const stat = await fs.stat(absolute);
      out.push({ path: relative, sizeBytes: stat.size, isDirectory: false });
    }
  }
  return out;
}

export interface IngestionResult {
  metadata: RepoMetadata;
  filesByPath: Map<string, RepoFile>;
  corpus: string;
  skippedFiles: string[];
  stats: CompilerStats;
  fileTree: string[];
  pr?: PrDiff;
}

/** Resolve the effective token budget: request > MAX_CORPUS_TOKENS env > 850k default. */
export function resolveMaxTokens(requestMax?: number, envValue?: string): number {
  if (requestMax !== undefined && requestMax > 0) return requestMax;
  const env = Number(envValue);
  if (envValue !== undefined && Number.isFinite(env) && env > 0) return env;
  return DEFAULT_MAX_TOKENS;
}

/** Normalize an optional subfolder path and reject traversal attempts. */
export function normalizeSubpath(rawSubpath?: string): string | undefined {
  if (!rawSubpath) return undefined;
  const trimmed = rawSubpath.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!trimmed) return undefined;
  const segments = trimmed.split("/").filter((s) => s.length > 0 && s !== ".");
  if (segments.some((s) => s === "..")) {
    throw badRequest("Subfolder path traversal is not allowed");
  }
  const normalized = segments.join("/");
  return normalized.length > 0 ? normalized : undefined;
}

export async function ingestRepository(
  parsed: ParsedGitHubUrl,
  opts: {
    branch?: string;
    subpath?: string;
    maxTokens?: number;
    config?: GitHubClientConfig;
    onProgress?: (event: IngestSseStageEvent) => void;
  } = {},
): Promise<IngestionResult> {
  const config = opts.config ?? {};
  const { owner, repo } = parsed;
  const normalizedSubpath = normalizeSubpath(opts.subpath);
  const allowPublicFallback = !config.baseUrl;
  let usePublicFallback = false;
  let fallbackHeadSha: string | undefined;

  // 1. Repository metadata.
  opts.onProgress?.({ stage: "fetching_metadata", label: "Fetching repo metadata" });
  let metaJson: {
    default_branch: string;
    description: string | null;
    language: string | null;
    stargazers_count: number;
    forks_count: number;
    pushed_at: string;
  };
  try {
    const metaResponse = await githubFetch(`/repos/${owner}/${repo}`, config);
    metaJson = (await metaResponse.json()) as typeof metaJson;
  } catch (error) {
    if (allowPublicFallback && error instanceof HttpError && error.status === 429) {
      usePublicFallback = true;
      const gitMeta = await fetchRepoMetaViaGit(owner, repo, opts.branch);
      fallbackHeadSha = gitMeta.headSha;
      metaJson = {
        default_branch: gitMeta.defaultBranch,
        description: null,
        language: null,
        stargazers_count: 0,
        forks_count: 0,
        pushed_at: new Date().toISOString(),
      };
    } else {
      throw error;
    }
  }

  // 2. Resolve the ref to ingest (PR head, explicit branch, or default branch).
  let prDiff: PrDiff | undefined;
  let ref: string;
  if (parsed.type === "pr") {
    prDiff = usePublicFallback
      ? await fetchPrDataViaPublicGit(owner, repo, parsed.prNumber)
      : await fetchPrData(owner, repo, parsed.prNumber, config);
    ref = prDiff.headSha;
    fallbackHeadSha = prDiff.headSha;
  } else {
    ref = opts.branch ?? metaJson.default_branch;
  }

  // 3. Head SHA at the ref.
  let commitSha: string;
  if (fallbackHeadSha) {
    commitSha = fallbackHeadSha;
  } else {
    try {
      const commitResponse = await githubFetch(
        `/repos/${owner}/${repo}/commits/${encodeURIComponent(ref)}`,
        config,
      );
      const commitJson = (await commitResponse.json()) as { sha: string };
      commitSha = commitJson.sha;
    } catch (error) {
      if (allowPublicFallback && error instanceof HttpError && error.status === 429) {
        usePublicFallback = true;
        const gitMeta = await fetchRepoMetaViaGit(owner, repo, opts.branch);
        commitSha = gitMeta.headSha;
      } else {
        throw error;
      }
    }
  }

  // 4. Download the tarball and extract it to a temp dir.
  opts.onProgress?.({ stage: "downloading_tarball", label: "Downloading tarball" });
  let tarballBuffer: ArrayBuffer;
  try {
    if (usePublicFallback) {
      tarballBuffer = await fetchTarballViaArchive(owner, repo, commitSha);
    } else {
      try {
        const tarballResponse = await githubFetch(
          `/repos/${owner}/${repo}/tarball/${encodeURIComponent(ref)}`,
          config,
        );
        tarballBuffer = await tarballResponse.arrayBuffer();
      } catch (innerError) {
        if (
          allowPublicFallback &&
          innerError instanceof HttpError &&
          innerError.status === 429
        ) {
          tarballBuffer = await fetchTarballViaArchive(owner, repo, commitSha);
        } else {
          throw innerError;
        }
      }
    }
  } catch (error) {
    if (error instanceof HttpError) {
      throw error;
    }
    if (error instanceof Error && error.message.includes("not found")) {
      throw notFound(`Repository ${owner}/${repo} not found`);
    }
    throw upstream("Failed to download tarball");
  }

  const extractDir = await fs.mkdtemp(path.join(os.tmpdir(), "repolens-x-"));
  const tarFile = path.join(os.tmpdir(), `repolens-tar-${commitSha}.tgz`);
  try {
    await fs.writeFile(tarFile, Buffer.from(tarballBuffer));
    try {
      await tar.x({ cwd: extractDir, f: tarFile });
    } catch {
      throw upstream("Failed to extract tarball");
    }

    // 5. Strip the {owner}-{repo}-{sha}/ root prefix and filter/line-stamp files.
    opts.onProgress?.({
      stage: "filtering_files",
      label: "Filtering & line-stamping files",
    });
    const rootEntries = await fs.readdir(extractDir);
    if (rootEntries.length !== 1) {
      throw upstream("Unexpected tarball layout");
    }
    const contentRoot = path.join(extractDir, rootEntries[0]);

    const candidates = await walk(contentRoot);
    const gitignorePath = path.join(contentRoot, ".gitignore");
    let gitignorePatterns: string[] = [];
    try {
      const text = await fs.readFile(gitignorePath, "utf8");
      gitignorePatterns = text.split(/\r?\n/).filter((line) => line.length > 0);
    } catch {
      // no .gitignore
    }
    const rules = defaultFilterRules(gitignorePatterns);

    const filesByPath = new Map<string, RepoFile>();
    const repoFiles: RepoFile[] = [];

    for (const candidate of candidates) {
      if (
        normalizedSubpath &&
        candidate.path !== normalizedSubpath &&
        !candidate.path.startsWith(`${normalizedSubpath}/`)
      ) {
        continue;
      }
      if (!shouldIncludeFile(candidate, rules)) continue;
      const absolute = path.join(contentRoot, ...candidate.path.split("/"));
      let content: string;
      try {
        content = await fs.readFile(absolute, "utf8");
      } catch {
        continue; // unreadable — skip
      }
      if (content.includes("\u{FFFD}")) continue; // replacement char: binary in disguise
      const repoFile: RepoFile = {
        path: candidate.path,
        language: inferLanguage(candidate.path),
        lineCount: content.length === 0 ? 0 : content.split("\n").length,
        charCount: content.length,
        estimatedTokens: Math.ceil(content.length / 4),
        content,
      };
      repoFiles.push(repoFile);
      filesByPath.set(candidate.path, repoFile);
    }

    if (normalizedSubpath && repoFiles.length === 0) {
      throw badRequest(`No eligible files found under subfolder "${normalizedSubpath}"`);
    }

    const maxTokens = resolveMaxTokens(opts.maxTokens, process.env.MAX_CORPUS_TOKENS);
    const compiled = compileCorpus({ files: repoFiles, maxTokens });

    const metadata: RepoMetadata = {
      owner,
      repo,
      defaultBranch: metaJson.default_branch,
      description: metaJson.description,
      language: metaJson.language,
      stars: metaJson.stargazers_count,
      forks: metaJson.forks_count,
      pushedAt: metaJson.pushed_at,
      headSha: commitSha,
    };

    return {
      metadata,
      filesByPath,
      corpus: compiled.corpus,
      skippedFiles: compiled.skippedFiles,
      stats: compiled.stats,
      fileTree: [...filesByPath.keys()].sort(),
      pr: prDiff,
    };
  } finally {
    await fs.rm(tarFile, { force: true }).catch(() => {});
    await fs.rm(extractDir, { recursive: true, force: true }).catch(() => {});
  }
}
