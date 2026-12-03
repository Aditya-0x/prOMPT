import { describe, expect, it, vi } from "vitest";
import {
  fetchPrDataViaPublicGit,
  fetchRepoMetaViaGit,
  fetchTarballViaArchive,
  parseLsRemoteHeadOutput,
  parsePrTitleFromHtml,
  parseSmartHttpUploadPackRefs,
} from "../githubPublicFallback.js";

describe("parseLsRemoteHeadOutput", () => {
  const sampleOut = [
    "ref: refs/heads/main\tHEAD",
    "9758cb66f47e82328f80ca59974dad0707f9ed48\tHEAD",
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\trefs/heads/release",
  ].join("\n");

  it("extracts defaultBranch and headSha from symref output", () => {
    expect(parseLsRemoteHeadOutput(sampleOut, "colinhacks", "zod")).toEqual({
      defaultBranch: "main",
      headSha: "9758cb66f47e82328f80ca59974dad0707f9ed48",
    });
  });

  it("uses matching branch SHA when explicit branch is requested", () => {
    expect(parseLsRemoteHeadOutput(sampleOut, "colinhacks", "zod", "release")).toEqual({
      defaultBranch: "main",
      headSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    });
  });

  it("throws 404 when requested branch is missing", () => {
    expect(() =>
      parseLsRemoteHeadOutput(sampleOut, "colinhacks", "zod", "missing-branch"),
    ).toThrow(/not found/i);
  });

  it("throws 404 when output has no default branch", () => {
    expect(() => parseLsRemoteHeadOutput("", "o", "empty")).toThrow(/no default branch/i);
  });
});

describe("fetchRepoMetaViaGit", () => {
  it("rejects flag-like branch names", async () => {
    const runGit = vi.fn();
    await expect(
      fetchRepoMetaViaGit("o", "r", "--upload-pack=evil", runGit),
    ).rejects.toThrow(/Invalid branch/i);
    expect(runGit).not.toHaveBeenCalled();
  });

  it("maps git repository not found stderr to 404 HttpError", async () => {
    const runGit = vi.fn().mockRejectedValue(
      new Error("fatal: repository 'https://github.com/o/missing.git/' not found"),
    );
    await expect(fetchRepoMetaViaGit("o", "missing", undefined, runGit)).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe("fetchTarballViaArchive", () => {
  it("downloads archive buffer from github.com archive endpoint", async () => {
    const payload = new TextEncoder().encode("tar-bytes").buffer;
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL) => new Response(payload, { status: 200 }),
    );
    const buf = await fetchTarballViaArchive(
      "colinhacks",
      "zod",
      "9758cb66f47e82328f80ca59974dad0707f9ed48",
      fetchImpl as unknown as typeof fetch,
    );
    expect(buf.byteLength).toBe(payload.byteLength);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "https://github.com/colinhacks/zod/archive/9758cb66f47e82328f80ca59974dad0707f9ed48.tar.gz",
    );
  });

  it("throws 404 HttpError when archive returns 404", async () => {
    const fetchImpl = vi.fn(async () => new Response("Not Found", { status: 404 }));
    await expect(
      fetchTarballViaArchive("o", "missing", "deadbeef", fetchImpl as unknown as typeof fetch),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("parsePrTitleFromHtml & fetchPrDataViaPublicGit", () => {
  it("extracts and decodes PR title from HTML page title", () => {
    const html =
      "<title>fix(utils/ipaddr): render &quot;::&quot; by devuser · Pull Request #4998 · honojs/hono · GitHub</title>";
    expect(parsePrTitleFromHtml(html, 4998)).toBe('fix(utils/ipaddr): render "::"');
  });

  it("resolves PR SHAs, title, and per-file unified diffs via public endpoints", async () => {
    const runGit = vi.fn().mockResolvedValue(
      [
        "1111111111111111111111111111111111111111\trefs/pull/4998/head",
        "2222222222222222222222222222222222222222\tHEAD",
      ].join("\n"),
    );

    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/pull/4998.diff")) {
        return new Response(
          "diff --git a/src/a.ts b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n",
          { status: 200 },
        );
      }
      return new Response(
        "<title>feat: clean fallback by alice · Pull Request #4998 · honojs/hono · GitHub</title>",
        { status: 200 },
      );
    });

    const pr = await fetchPrDataViaPublicGit("honojs", "hono", 4998, {
      runGit,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(pr.prNumber).toBe(4998);
    expect(pr.title).toBe("feat: clean fallback");
    expect(pr.headSha).toBe("1111111111111111111111111111111111111111");
    expect(pr.baseSha).toBe("2222222222222222222222222222222222222222");
    expect(pr.changedFiles).toEqual(["src/a.ts"]);
    expect(pr.diffs["src/a.ts"]).toContain("+new");
  });

  it("throws 404 when refs/pull/<n>/head is absent (e.g. GitHub Discussion URL)", async () => {
    const runGit = vi.fn().mockResolvedValue("2222222222222222222222222222222222222222\tHEAD\n");
    await expect(
      fetchPrDataViaPublicGit("honojs", "hono", 3900, { runGit }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("parseSmartHttpUploadPackRefs", () => {
  const pkt = (line: string) =>
    (line.length + 4).toString(16).padStart(4, "0") + line;

  it("parses Smart HTTP pkt-line capabilities and ref hashes into ls-remote format", () => {
    const raw =
      pkt("# service=git-upload-pack\n") +
      "0000" +
      pkt("9758cb66f47e82328f80ca59974dad0707f9ed48 HEAD\0multi_ack symref=HEAD:refs/heads/main agent=git/github\n") +
      pkt("9758cb66f47e82328f80ca59974dad0707f9ed48 refs/heads/main\n") +
      pkt("1111111111111111111111111111111111111111 refs/pull/4998/head\n") +
      "0000";

    const parsed = parseSmartHttpUploadPackRefs(raw);
    expect(parsed).toContain("ref: refs/heads/main\tHEAD");
    expect(parsed).toContain("9758cb66f47e82328f80ca59974dad0707f9ed48\tHEAD");
    expect(parsed).toContain("1111111111111111111111111111111111111111\trefs/pull/4998/head");
    expect(parseLsRemoteHeadOutput(parsed, "colinhacks", "zod")).toEqual({
      defaultBranch: "main",
      headSha: "9758cb66f47e82328f80ca59974dad0707f9ed48",
    });
  });
});
