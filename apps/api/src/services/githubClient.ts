import { badRequest, upstream, notFound, rateLimited } from "./httpError.js";

export interface GitHubClientConfig {
  token?: string;
  baseUrl?: string;
}

const DEFAULT_BASE_URL = "https://api.github.com";

/**
 * Fetch wrapper for the GitHub REST API. Sends standard headers, optional
 * bearer auth, and maps non-2xx/network failures to HttpError.
 */
export async function githubFetch(
  path: string,
  config: GitHubClientConfig,
  init?: RequestInit,
): Promise<Response> {
  const url = `${config.baseUrl ?? DEFAULT_BASE_URL}${path}`;
  const headers = new Headers(init?.headers);
  headers.set("User-Agent", "repo-lens");
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/vnd.github+json");
  }
  if (config.token) {
    headers.set("Authorization", `Bearer ${config.token}`);
  }

  let response: Response;
  try {
    response = await fetch(url, { ...init, headers });
  } catch (cause) {
    throw upstream(`GitHub request failed: ${cause instanceof Error ? cause.message : "network error"}`);
  }

  if (response.ok) {
    return response;
  }

  if (response.status === 404) {
    throw notFound(`GitHub resource not found: ${path} (verify the repository/PR is public)`);
  }
  if (response.status === 401) {
    throw badRequest("GitHub authentication failed (401): verify GITHUB_TOKEN in .env");
  }

  const remaining = response.headers.get("x-ratelimit-remaining");
  if (response.status === 429) {
    throw rateLimited("GitHub API rate limit exceeded; set GITHUB_TOKEN in .env for higher limits");
  }
  if (response.status === 403) {
    const bodyText = await response.text().catch(() => "");
    if (remaining === "0" || /rate limit/i.test(bodyText)) {
      throw rateLimited("GitHub API rate limit exceeded; set GITHUB_TOKEN in .env for higher limits");
    }
    throw badRequest(
      "GitHub access denied (403): repository may be private or require GITHUB_TOKEN",
    );
  }
  throw upstream(`Upstream GitHub error (${response.status})`);
}

export function gitHubConfigFromEnv(env: NodeJS.ProcessEnv): GitHubClientConfig {
  return {
    token: env.GITHUB_TOKEN || undefined,
    baseUrl: env.GITHUB_API_BASE || undefined,
  };
}
