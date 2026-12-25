import type { PrDiff } from "../shared/schemas.js";
import { githubFetch, type GitHubClientConfig } from "./githubClient.js";
import { HttpError } from "./httpError.js";
import { fetchPrDataViaPublicGit, splitDiff } from "./githubPublicFallback.js";

export { splitDiff };

interface PrMeta {
  title: string;
  head: { sha: string };
  base: { sha: string };
}

/**
 * Fetch PR metadata, head/base SHAs, and per-file unified diffs.
 * The repository itself is ingested separately at the PR head ref.
 */
export async function fetchPrData(
  owner: string,
  repo: string,
  prNumber: number,
  config: GitHubClientConfig,
): Promise<PrDiff> {
  let metaResponse: Response;
  try {
    metaResponse = await githubFetch(
      `/repos/${owner}/${repo}/pulls/${prNumber}`,
      config,
    );
  } catch (error) {
    if (!config.baseUrl && error instanceof HttpError && error.status === 429) {
      return fetchPrDataViaPublicGit(owner, repo, prNumber);
    }
    throw error;
  }
  const meta = (await metaResponse.json()) as PrMeta;

  let rawDiff = "";
  try {
    const apiDiffResponse = await githubFetch(
      `/repos/${owner}/${repo}/pulls/${prNumber}`,
      config,
      { headers: { Accept: "application/vnd.github.v3.diff" } },
    );
    rawDiff = await apiDiffResponse.text();
  } catch (error) {
    if (config.baseUrl) {
      throw error;
    }
    const diffResponse = await fetch(
      `https://github.com/${owner}/${repo}/pull/${prNumber}.diff`,
    );
    rawDiff = diffResponse.ok ? await diffResponse.text() : "";
  }

  const diffs = splitDiff(rawDiff);

  return {
    prNumber,
    title: meta.title,
    headSha: meta.head.sha,
    baseSha: meta.base.sha,
    changedFiles: Object.keys(diffs).sort(),
    diffs,
  };
}
