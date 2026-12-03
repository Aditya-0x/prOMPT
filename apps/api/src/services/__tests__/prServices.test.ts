import { describe, expect, it, vi } from "vitest";
import type { ArchitectureNode } from "@repo-lens/shared";
import { analyzePullRequest, reconcileAffectedNodeIds } from "../prAnalyzer.js";
import { answerImplementationQuery } from "../implementationQA.js";
import { splitDiff } from "../prFetcher.js";
import { normalizeSubpath } from "../repoIngester.js";
import { buildStablePrefix, type GeminiClient } from "../geminiClient.js";
import type { Session } from "../../store/sessionStore.js";

const SAMPLE_NODES: ArchitectureNode[] = [
  {
    id: "auth-middleware",
    label: "Auth Middleware",
    layer: "backend",
    summary: "Verifies JWT sessions.",
    files: ["src/auth.ts"],
    keyExports: ["requireAuth"],
  },
  {
    id: "orders-routes",
    label: "Orders Routes",
    layer: "backend",
    summary: "Order endpoints.",
    files: ["src/orders.ts"],
    keyExports: ["ordersRouter"],
  },
];

function makePrSession(withPr = true): Session {
  return {
    sessionId: "pr-session-1",
    createdAt: 0,
    lastAccessedAt: 0,
    metadata: {
      owner: "o",
      repo: "r",
      defaultBranch: "main",
      description: null,
      language: "TypeScript",
      stars: 1,
      forks: 0,
      pushedAt: "2026-12-01T00:00:00Z",
      headSha: "headsha1",
    },
    filesByPath: new Map([
      [
        "src/auth.ts",
        {
          path: "src/auth.ts",
          language: "TypeScript",
          lineCount: 5,
          charCount: 80,
          estimatedTokens: 20,
          content: "line1\nline2\nline3\nline4\nline5",
        },
      ],
    ]),
    corpus: "=== FILE: src/auth.ts (5 lines) ===\nL0001: line1",
    architectureMap: {
      repoSummary: "Sample",
      techStack: ["TypeScript"],
      entryPoints: [],
      nodes: SAMPLE_NODES,
      edges: [],
    },
    pr: withPr
      ? {
          prNumber: 77,
          title: "fix: enforce token expiry",
          headSha: "headsha1",
          baseSha: "basesha0",
          changedFiles: ["src/auth.ts"],
          diffs: {
            "src/auth.ts": "@@ -1,2 +1,3 @@\n-old\n+new",
          },
        }
      : undefined,
  };
}

describe("splitDiff", () => {
  it("splits multi-file unified diffs keyed by b/ path", () => {
    const raw = [
      "diff --git a/src/a.ts b/src/a.ts",
      "@@ -1 +1 @@",
      "-a",
      "+b",
      "diff --git a/src/b.ts b/src/b.ts",
      "@@ -2 +2 @@",
      "-c",
      "+d",
    ].join("\n");

    const parsed = splitDiff(raw);
    expect(Object.keys(parsed)).toEqual(["src/a.ts", "src/b.ts"]);
    expect(parsed["src/a.ts"]).toContain("+b");
    expect(parsed["src/b.ts"]).toContain("+d");
  });
});

describe("reconcileAffectedNodeIds & analyzePullRequest", () => {
  it("maps changed files to ArchitectureMap node IDs and normalizes reported labels", () => {
    const reconciled = reconcileAffectedNodeIds(
      ["Orders Routes", "unknown", "missing-node"],
      ["src/auth.ts"],
      SAMPLE_NODES,
    );
    expect(reconciled).toEqual(["auth-middleware", "orders-routes"]);
  });

  it("passes ArchitectureMap nodes in prompt, reconciles node IDs, and verifies citations", async () => {
    const session = makePrSession(true);
    const generateStructured = vi.fn<GeminiClient["generateStructured"]>(async () => ({
      json: {
        prNumber: 77,
        title: "fix: enforce token expiry",
        summary: "Adds expiry validation.",
        changedFiles: ["src/auth.ts"],
        affectedNodeIds: ["Orders Routes"],
        blastRadius: "medium",
        architecturalImpact: "Touches auth boundary.",
        walkthroughSteps: [
          {
            title: "Check expiry guard",
            explanation: "Verifies token timestamp.",
            citation: {
              filePath: "/src/auth.ts",
              startLine: 2,
              endLine: 40, // deliberately out-of-bounds -> clamped to 5
              reason: "Expiry check.",
            },
          },
          {
            title: "Missing file check",
            explanation: "Nonexistent.",
            citation: {
              filePath: "src/ghost.ts",
              startLine: 1,
              endLine: 2,
              reason: "Missing.",
            },
          },
        ],
      },
      usage: { promptTokenCount: 1000, cachedContentTokenCount: 900, candidatesTokenCount: 120 },
    }));

    const client: GeminiClient = { model: "gemini-2.5-pro", generateStructured };
    const { analysis } = await analyzePullRequest(session, client);

    expect(generateStructured).toHaveBeenCalledTimes(1);
    const callArgs = generateStructured.mock.calls[0]?.[0];
    expect(callArgs?.userTurn).toContain("GENERATED ARCHITECTURE MODULES");
    expect(callArgs?.userTurn).toContain("auth-middleware");

    expect(analysis.affectedNodeIds).toEqual(["auth-middleware", "orders-routes"]);
    expect(analysis.walkthroughSteps[0]?.citation.filePath).toBe("src/auth.ts");
    expect(analysis.walkthroughSteps[0]?.citation.endLine).toBe(5);
    expect(analysis.walkthroughSteps[0]?.citation.verified).toBe(true);
    expect(analysis.walkthroughSteps[1]?.citation.verified).toBe(false);
  });
});

describe("answerImplementationQuery with PR context", () => {
  it("appends PR diff in userTurn while keeping buildStablePrefix byte-identical", async () => {
    const prSession = makePrSession(true);
    const plainSession = makePrSession(false);

    // Cache prefix must remain byte-identical regardless of PR diff
    expect(buildStablePrefix(prSession)).toEqual(buildStablePrefix(plainSession));

    const generateStructured = vi.fn<GeminiClient["generateStructured"]>(async () => ({
      json: {
        directAnswer: "Check src/auth.ts.",
        affectedModules: ["auth-middleware"],
        implementationSteps: [],
        edgeCases: [],
      },
      usage: { promptTokenCount: 1000, cachedContentTokenCount: 950, candidatesTokenCount: 80 },
    }));
    const client: GeminiClient = { model: "gemini-2.5-pro", generateStructured };

    await answerImplementationQuery(prSession, "Does this break callers?", [], client);
    const prPrompt = generateStructured.mock.calls[0]?.[0]?.userTurn;
    expect(prPrompt).toContain("=== PR DIFF (PR #77: fix: enforce token expiry) ===");
    expect(prPrompt).toContain("Does this break callers?");

    await answerImplementationQuery(plainSession, "Where is auth?", [], client);
    const plainPrompt = generateStructured.mock.calls[1]?.[0]?.userTurn;
    expect(plainPrompt).not.toContain("=== PR DIFF");
  });
});

describe("normalizeSubpath", () => {
  it("normalizes valid subfolder paths and rejects traversal", () => {
    expect(normalizeSubpath(" /packages/core/ ")).toBe("packages/core");
    expect(normalizeSubpath("apps\\api")).toBe("apps/api");
    expect(normalizeSubpath("   ")).toBeUndefined();
    expect(() => normalizeSubpath("../secrets")).toThrow(/traversal/i);
  });
});
