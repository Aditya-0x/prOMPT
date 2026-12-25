import { execFile } from "node:child_process";
import type { PrDiff } from "../shared/schemas.js";
import { badRequest, HttpError, notFound, upstream } from "./httpError.js";

export interface GitRepoMetaFallback {
  defaultBranch: string;
  headSha: string;
}

export type GitCommandRunner = (args: string[]) => Promise<string>;

const GIT_TIMEOUT_MS = 20_000;
const GIT_MAX_BUFFER_BYTES = 4 * 1024 * 1024;
const USER_AGENT = "repo-lens";

/**
 * Parse Git Smart HTTP `info/refs?service=git-upload-pack` pkt-line response
 * into lines matching `git ls-remote --symref` output.
 */
export function parseSmartHttpUploadPackRefs(raw: string): string {
  const out: string[] = [];
  let pos = 0;

  while (pos + 4 <= raw.length) {
    const lenHex = raw.slice(pos, pos + 4);
    const pktLen = Number.parseInt(lenHex, 16);
    if (Number.isNaN(pktLen)) {
      break;
    }
    if (pktLen === 0) {
      pos += 4;
      continue;
    }
    if (pktLen < 4 || pos + pktLen > raw.length) {
      break;
    }
    const line = raw.slice(pos + 4, pos + pktLen).replace(/\r?\n$/, "");
    pos += pktLen;

    if (line.startsWith("#")) {
      continue;
    }

    const nulIdx = line.indexOf("\0");
    if (nulIdx !== -1) {
      const headPart = line.slice(0, nulIdx);
      const caps = line.slice(nulIdx + 1);
      const symrefMatch = /\bsymref=HEAD:(refs\/heads\/\S+)/.exec(caps);
      if (symrefMatch) {
        out.push(`ref: ${symrefMatch[1]}\tHEAD`);
      }
      const refMatch = /^([0-9a-f]{40})\s+(\S+)$/i.exec(headPart);
      if (refMatch) {
        out.push(`${refMatch[1]}\t${refMatch[2]}`);
      }
      continue;
    }

    const refMatch = /^([0-9a-f]{40})\s+(\S+)$/i.exec(line);
    if (refMatch) {
      out.push(`${refMatch[1]}\t${refMatch[2]}`);
    }
  }

  return out.join("\n");
}

async function fetchGitRefsOverHttps(
  repoUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const response = await fetchImpl(
    `${repoUrl}/info/refs?service=git-upload-pack`,
    { headers: { "User-Agent": "git/2.40" } },
  );
  if (response.status === 404) {
    throw new Error(`Repository not found: ${repoUrl}`);
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error(`Authentication failed (${response.status}): ${repoUrl}`);
  }
  if (!response.ok) {
    throw new Error(`Git Smart HTTP request failed (${response.status})`);
  }
  const text = await response.text();
  return parseSmartHttpUploadPackRefs(text);
}

function execGit(args: string[]): Promise<string> {
  const repoUrl = args.find((arg) => arg.startsWith("https://"));
  if (process.env.VERCEL === "1" && repoUrl) {
    return fetchGitRefsOverHttps(repoUrl);
  }

  return new Promise((resolve, reject) => {
    execFile(
      "git",
      args,
      {
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: GIT_MAX_BUFFER_BYTES,
      },
      (error, stdout, stderr) => {
        if (error) {
          const errno = (error as NodeJS.ErrnoException).code;
          if ((errno === "ENOENT" || /ENOENT|not recognized/i.test(error.message)) && repoUrl) {
            void fetchGitRefsOverHttps(repoUrl).then(resolve, reject);
            return;
          }
          const detail = [stderr, error.message].filter(Boolean).join(" ").trim();
          reject(new Error(detail || "git command failed"));
          return;
        }
        resolve(stdout);
      },
    );
  });
}

function mapGitError(owner: string, repo: string, error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (/repository\s+not\s+found|not\s+found/i.test(message)) {
    return notFound(
      `Repository ${owner}/${repo} not found (verify the repository is public)`,
    );
  }
  if (/authentication failed|could not read username|permission.*denied|403/i.test(message)) {
    return badRequest(
      `GitHub access denied for ${owner}/${repo}: repository may be private or require GITHUB_TOKEN`,
    );
  }
  return upstream(`Git fallback failed for ${owner}/${repo}: ${message}`);
}

/** Split a full unified diff into per-file diff blocks, keyed by the b/ path. */
export function splitDiff(rawDiff: string): Record<string, string> {
  const diffs: Record<string, string> = {};
  let currentFile: string | null = null;
  let currentLines: string[] = [];

  for (const line of rawDiff.split("\n")) {
    const match = /^diff --git a\/(.*) b\/(.*)$/.exec(line);
    if (match) {
      if (currentFile !== null) {
        diffs[currentFile] = currentLines.join("\n");
      }
      currentFile = match[2];
      currentLines = [line];
    } else if (currentFile !== null) {
      currentLines.push(line);
    }
  }
  if (currentFile !== null) {
    diffs[currentFile] = currentLines.join("\n");
  }
  return diffs;
}

/** Parse `git ls-remote --symref` stdout into `{ defaultBranch, headSha }`. */
export function parseLsRemoteHeadOutput(
  stdout: string,
  owner: string,
  repo: string,
  branch?: string,
): GitRepoMetaFallback {
  let defaultBranch: string | undefined;
  const shaByRef = new Map<string, string>();

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const symrefMatch = /^ref:\s+refs\/heads\/(\S+)\s+HEAD$/.exec(line);
    if (symrefMatch) {
      defaultBranch = symrefMatch[1];
      continue;
    }

    const shaMatch = /^([0-9a-f]{40})\s+(.+)$/i.exec(line);
    if (shaMatch) {
      shaByRef.set(shaMatch[2].trim(), shaMatch[1].toLowerCase());
    }
  }

  if (branch) {
    const branchSha =
      shaByRef.get(`refs/heads/${branch}`) ??
      shaByRef.get(`refs/tags/${branch}`) ??
      (/^[0-9a-f]{40}$/i.test(branch) ? branch.toLowerCase() : undefined);
    if (!branchSha) {
      throw notFound(`Branch or ref "${branch}" not found in ${owner}/${repo}`);
    }
    return {
      defaultBranch: defaultBranch ?? branch,
      headSha: branchSha,
    };
  }

  const resolvedSha =
    shaByRef.get("HEAD") ??
    (defaultBranch ? shaByRef.get(`refs/heads/${defaultBranch}`) : undefined);
  if (!defaultBranch || !resolvedSha) {
    throw notFound(`Repository ${owner}/${repo} has no default branch commits`);
  }

  return { defaultBranch, headSha: resolvedSha };
}

/** Resolve default branch and commit SHA via `git ls-remote` (bypasses REST 60/hr IP limit). */
export async function fetchRepoMetaViaGit(
  owner: string,
  repo: string,
  branch?: string,
  runGit: GitCommandRunner = execGit,
): Promise<GitRepoMetaFallback> {
  if (branch && branch.startsWith("-")) {
    throw badRequest("Invalid branch name");
  }
  const repoUrl = `https://github.com/${owner}/${repo}.git`;
  const args = [
    "ls-remote",
    "--symref",
    "--",
    repoUrl,
    "HEAD",
    ...(branch ? [`refs/heads/${branch}`, `refs/tags/${branch}`] : []),
  ];

  try {
    const stdout = await runGit(args);
    return parseLsRemoteHeadOutput(stdout, owner, repo, branch);
  } catch (error) {
    throw mapGitError(owner, repo, error);
  }
}

/** Download a repository tarball from public github.com archive URLs. */
export async function fetchTarballViaArchive(
  owner: string,
  repo: string,
  ref: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ArrayBuffer> {
  const url = `https://github.com/${owner}/${repo}/archive/${encodeURIComponent(ref)}.tar.gz`;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: { "User-Agent": USER_AGENT },
    });
  } catch (cause) {
    throw upstream(
      `GitHub archive download failed: ${cause instanceof Error ? cause.message : "network error"}`,
    );
  }

  if (response.status === 404) {
    throw notFound(`Repository ${owner}/${repo} not found`);
  }
  if (!response.ok) {
    throw upstream(`GitHub archive download failed (${response.status})`);
  }

  return response.arrayBuffer();
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Extract clean PR title from a public GitHub PR HTML page `<title>` tag. */
export function parsePrTitleFromHtml(html: string, prNumber: number): string {
  const match = /<title>([\s\S]*?)<\/title>/i.exec(html);
  if (!match) return `Pull Request #${prNumber}`;
  const decoded = decodeHtmlEntities(match[1].replace(/\s+/g, " ").trim());
  const cleaned = decoded
    .replace(/\s+by\s+\S+\s+·\s+Pull Request\s+#\d+.*$/i, "")
    .replace(/\s+·\s+Pull Request\s+#\d+.*$/i, "")
    .trim();
  return cleaned.length > 0 ? cleaned : `Pull Request #${prNumber}`;
}

/**
 * Resolve PR head/base SHAs, title, and unified diff without using api.github.com REST calls.
 */
export async function fetchPrDataViaPublicGit(
  owner: string,
  repo: string,
  prNumber: number,
  deps: { runGit?: GitCommandRunner; fetchImpl?: typeof fetch } = {},
): Promise<PrDiff> {
  const runGit = deps.runGit ?? execGit;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const repoUrl = `https://github.com/${owner}/${repo}.git`;

  let stdout: string;
  try {
    stdout = await runGit([
      "ls-remote",
      "--",
      repoUrl,
      `refs/pull/${prNumber}/head`,
      "HEAD",
    ]);
  } catch (error) {
    throw mapGitError(owner, repo, error);
  }

  let headSha: string | undefined;
  let baseSha: string | undefined;
  const prRef = `refs/pull/${prNumber}/head`;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([0-9a-f]{40})\s+(.+)$/i.exec(line);
    if (!match) continue;
    const sha = match[1].toLowerCase();
    const refName = match[2].trim();
    if (refName === prRef) headSha = sha;
    if (refName === "HEAD") baseSha = sha;
  }

  if (!headSha) {
    throw notFound(
      `Pull request #${prNumber} not found in ${owner}/${repo} (verify the URL points to a pull request)`,
    );
  }

  const [diffRes, pageRes] = await Promise.all([
    fetchImpl(`https://github.com/${owner}/${repo}/pull/${prNumber}.diff`, {
      headers: { "User-Agent": USER_AGENT },
    }).catch(() => null),
    fetchImpl(`https://github.com/${owner}/${repo}/pull/${prNumber}`, {
      headers: { "User-Agent": USER_AGENT },
    }).catch(() => null),
  ]);

  if (!diffRes) {
    throw upstream(`Failed to fetch diff for ${owner}/${repo}#${prNumber}`);
  }
  if (diffRes.status === 404) {
    throw notFound(`Pull request #${prNumber} diff not found in ${owner}/${repo}`);
  }
  if (!diffRes.ok) {
    throw upstream(`GitHub diff request failed (${diffRes.status})`);
  }

  const rawDiff = await diffRes.text();
  const title =
    pageRes && pageRes.ok
      ? parsePrTitleFromHtml(await pageRes.text(), prNumber)
      : `Pull Request #${prNumber}`;
  const diffs = splitDiff(rawDiff);

  return {
    prNumber,
    title,
    headSha,
    baseSha: baseSha ?? headSha,
    changedFiles: Object.keys(diffs).sort(),
    diffs,
  };
}
