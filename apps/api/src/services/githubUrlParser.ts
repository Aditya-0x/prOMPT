import { badRequest } from "./httpError.js";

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

/**
 * Parse a GitHub repository, branch, or pull-request URL into a structured
 * descriptor. Throws HttpError(400) with a message naming the offending
 * element for any URL outside the accepted grammar:
 *   https://github.com/{owner}/{repo}
 *   https://github.com/{owner}/{repo}/tree/{branch}
 *   https://github.com/{owner}/{repo}/pull/{n}
 * (each with optional trailing slash; www. prefix is normalised).
 */
export function parseGitHubUrl(rawUrl: string): ParsedGitHubUrl {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw badRequest(`Invalid URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "https:") {
    throw badRequest(`Unsupported protocol: ${parsed.protocol.replace(":", "")}; only https is supported`);
  }

  const host = parsed.hostname.replace(/^www\./, "");
  if (host !== "github.com") {
    throw badRequest(`Unsupported host: ${host}; only github.com URLs are accepted`);
  }

  const segments = parsed.pathname
    .split("/")
    .filter((s) => s.length > 0);

  if (segments.length < 2) {
    throw badRequest(`Missing owner or repo segment in URL: ${rawUrl}`);
  }

  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/, "");

  if (segments.length === 2) {
    return { type: "repo", owner, repo };
  }

  const kind = segments[2];

  if (kind === "tree") {
    if (segments.length < 4) {
      throw badRequest("Missing branch name after /tree/");
    }
    const branch = segments.slice(3).join("/");
    return { type: "repo", owner, repo, branch };
  }

  if (kind === "pull") {
    if (segments.length !== 4) {
      throw badRequest(
        `Unsupported path after /pull/${segments[3] ?? ""}: only /pull/{n} is supported`,
      );
    }
    const prText = segments[3];
    const prNumber = Number(prText);
    if (!/^\d+$/.test(prText) || prNumber < 1) {
      throw badRequest(`Invalid pull request number: ${prText}`);
    }
    return { type: "pr", owner, repo, prNumber };
  }

  throw badRequest(
    `Unsupported path segment: /${kind}; only /tree/{branch} and /pull/{n} are supported`,
  );
}