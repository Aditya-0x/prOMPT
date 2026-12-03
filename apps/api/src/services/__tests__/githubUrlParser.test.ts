import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { parseGitHubUrl } from "../githubUrlParser.js";
import { HttpError } from "../httpError.js";

const identifier = fc.stringMatching(/^[a-z][a-z0-9-]{0,20}$/);

describe("parseGitHubUrl", () => {
  it("round-trips plain repo URLs", () => {
    fc.assert(
      fc.property(identifier, identifier, (owner, repo) => {
        const parsed = parseGitHubUrl(`https://github.com/${owner}/${repo}`);
        expect(parsed).toEqual({ type: "repo", owner, repo });
      }),
      { numRuns: 100 },
    );
  });

  it("round-trips repo URLs with trailing slash", () => {
    const parsed = parseGitHubUrl("https://github.com/facebook/react/");
    expect(parsed).toEqual({ type: "repo", owner: "facebook", repo: "react" });
  });

  it("round-trips tree/branch URLs", () => {
    fc.assert(
      fc.property(identifier, identifier, identifier, (owner, repo, branch) => {
        const parsed = parseGitHubUrl(`https://github.com/${owner}/${repo}/tree/${branch}`);
        expect(parsed.type).toBe("repo");
        if (parsed.type === "repo") {
          expect(parsed.owner).toBe(owner);
          expect(parsed.repo).toBe(repo);
          expect(parsed.branch).toBe(branch);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("round-trips PR URLs", () => {
    fc.assert(
      fc.property(identifier, identifier, fc.integer({ min: 1, max: 99999 }), (owner, repo, n) => {
        const parsed = parseGitHubUrl(`https://github.com/${owner}/${repo}/pull/${n}`);
        expect(parsed).toEqual({ type: "pr", owner, repo, prNumber: n });
      }),
      { numRuns: 100 },
    );
  });

  it("normalizes www.github.com", () => {
    const parsed = parseGitHubUrl("https://www.github.com/owner/repo");
    expect(parsed).toEqual({ type: "repo", owner: "owner", repo: "repo" });
  });

  it("rejects non-github hosts with a message naming the host", () => {
    try {
      parseGitHubUrl("https://gitlab.com/owner/repo");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(HttpError);
      const httpError = err as HttpError;
      expect(httpError.status).toBe(400);
      expect(httpError.message).toContain("gitlab.com");
    }
  });

  it("rejects missing owner/repo", () => {
    expect(() => parseGitHubUrl("https://github.com/")).toThrow(HttpError);
    expect(() => parseGitHubUrl("https://github.com/only-owner")).toThrow(HttpError);
  });

  it("rejects non-numeric and non-positive PR numbers", () => {
    expect(() => parseGitHubUrl("https://github.com/o/r/pull/abc")).toThrow(/Invalid pull request number: abc/);
    expect(() => parseGitHubUrl("https://github.com/o/r/pull/0")).toThrow(/Invalid pull request number: 0/);
  });

  it("rejects unsupported extra segments", () => {
    expect(() => parseGitHubUrl("https://github.com/o/r/pull/123/files")).toThrow(HttpError);
    expect(() => parseGitHubUrl("https://github.com/o/r/blob/main/src/index.ts")).toThrow(/Unsupported path segment/);
  });

  it("rejects non-https", () => {
    expect(() => parseGitHubUrl("http://github.com/o/r")).toThrow(/protocol/i);
    expect(() => parseGitHubUrl("git@github.com:o/r.git")).toThrow();
  });

  it("rejects garbage input", () => {
    expect(() => parseGitHubUrl("not a url")).toThrow(/Invalid URL/);
  });
});