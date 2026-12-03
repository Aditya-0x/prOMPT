import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import * as tar from "tar";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  githubFetch: vi.fn(),
  fetchRepoMetaViaGit: vi.fn(),
  fetchTarballViaArchive: vi.fn(),
  fetchPrDataViaPublicGit: vi.fn(),
}));

vi.mock("../githubClient.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../githubClient.js")>();
  return {
    ...actual,
    githubFetch: (...args: unknown[]) => mocks.githubFetch(...args),
  };
});

vi.mock("../githubPublicFallback.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../githubPublicFallback.js")>();
  return {
    ...actual,
    fetchRepoMetaViaGit: (...args: unknown[]) => mocks.fetchRepoMetaViaGit(...args),
    fetchTarballViaArchive: (...args: unknown[]) => mocks.fetchTarballViaArchive(...args),
    fetchPrDataViaPublicGit: (...args: unknown[]) => mocks.fetchPrDataViaPublicGit(...args),
  };
});

const { ingestRepository } = await import("../repoIngester.js");
const { rateLimited } = await import("../httpError.js");

async function buildSampleTarball(rootName: string): Promise<ArrayBuffer> {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "repolens-fallback-test-"));
  const repoDir = path.join(tmpRoot, rootName);
  const tarOut = path.join(tmpRoot, "bundle.tgz");
  try {
    await fs.mkdir(path.join(repoDir, "src"), { recursive: true });
    await fs.writeFile(
      path.join(repoDir, "src", "index.ts"),
      "export const ok = true;\n",
      "utf8",
    );
    await tar.c({ gzip: true, cwd: tmpRoot, file: tarOut }, [rootName]);
    const buf = await fs.readFile(tarOut);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }
}

beforeEach(() => {
  mocks.githubFetch.mockReset();
  mocks.fetchRepoMetaViaGit.mockReset();
  mocks.fetchTarballViaArchive.mockReset();
  mocks.fetchPrDataViaPublicGit.mockReset();
});

describe("repoIngester rate-limit public fallback", () => {
  it("falls back to git ls-remote and github archive when api.github.com returns 429", async () => {
    mocks.githubFetch.mockRejectedValue(rateLimited("GitHub API rate limit exceeded"));
    mocks.fetchRepoMetaViaGit.mockResolvedValue({
      defaultBranch: "main",
      headSha: "1234567890abcdef1234567890abcdef12345678",
    });
    const tarBuf = await buildSampleTarball("zod-1234567890abcdef1234567890abcdef12345678");
    mocks.fetchTarballViaArchive.mockResolvedValue(tarBuf);

    const stages: string[] = [];
    const result = await ingestRepository(
      { type: "repo", owner: "colinhacks", repo: "zod" },
      {
        onProgress: (e) => stages.push(e.stage),
      },
    );

    expect(result.metadata.owner).toBe("colinhacks");
    expect(result.metadata.defaultBranch).toBe("main");
    expect(result.metadata.headSha).toBe("1234567890abcdef1234567890abcdef12345678");
    expect(result.fileTree).toEqual(["src/index.ts"]);
    expect(result.corpus).toContain("L0001: export const ok = true;");
    expect(stages).toEqual(["fetching_metadata", "downloading_tarball", "filtering_files"]);
    expect(mocks.fetchRepoMetaViaGit).toHaveBeenCalledTimes(1);
    expect(mocks.fetchTarballViaArchive).toHaveBeenCalledTimes(1);
  });

  it("propagates 429 without git fallback when custom baseUrl is set", async () => {
    mocks.githubFetch.mockRejectedValue(rateLimited("GitHub API rate limit exceeded"));

    await expect(
      ingestRepository(
        { type: "repo", owner: "colinhacks", repo: "zod" },
        { config: { baseUrl: "https://mock.github.local" } },
      ),
    ).rejects.toMatchObject({ status: 429 });
    expect(mocks.fetchRepoMetaViaGit).not.toHaveBeenCalled();
  });
});
