import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { IngestionResult } from "../../services/repoIngester.js";
import type { GenerateContentFn } from "../../services/geminiClient.js";

const ingestStub = vi.hoisted(() => vi.fn());
const geminiGenerateStub = vi.hoisted(() => vi.fn());

vi.mock("../../services/repoIngester.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/repoIngester.js")>();
  return {
    ...actual,
    ingestRepository: (parsed: unknown, opts: unknown) => ingestStub(parsed, opts),
  };
});

vi.mock("../../services/geminiClient.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../services/geminiClient.js")>();
  return {
    ...actual,
    geminiClientFromEnv: () =>
      actual.createGeminiClient("gemini-2.5-pro", geminiGenerateStub as GenerateContentFn),
  };
});

const { createApp } = await import("../../app.js");
const { rateLimited } = await import("../../services/httpError.js");

let app: Express;

function makeIngestionResult(withPr = false): IngestionResult {
  const contentA = "import { helper } from './b';\nexport const a = helper();\n";
  const contentB = "export function helper() {\n  return 42;\n}\n";
  return {
    metadata: {
      owner: "acme",
      repo: "demo",
      defaultBranch: "main",
      description: "Demo repo",
      language: "TypeScript",
      stars: 10,
      forks: 2,
      pushedAt: "2026-12-01T00:00:00Z",
      headSha: "abc123456789",
    },
    filesByPath: new Map([
      [
        "src/a.ts",
        {
          path: "src/a.ts",
          language: "TypeScript",
          lineCount: 3,
          charCount: contentA.length,
          estimatedTokens: 15,
          content: contentA,
        },
      ],
      [
        "src/b.ts",
        {
          path: "src/b.ts",
          language: "TypeScript",
          lineCount: 4,
          charCount: contentB.length,
          estimatedTokens: 12,
          content: contentB,
        },
      ],
    ]),
    corpus: [
      "=== FILE: src/a.ts (3 lines) ===",
      "L0001: import { helper } from './b';",
      "L0002: export const a = helper();",
      "",
      "=== FILE: src/b.ts (4 lines) ===",
      "L0001: export function helper() {",
      "L0002:   return 42;",
      "L0003: }",
    ].join("\n"),
    skippedFiles: ["budget:docs/huge.md"],
    stats: { fileCount: 2, totalLines: 7, estimatedTokens: 60, skippedCount: 1 },
    fileTree: ["src/a.ts", "src/b.ts"],
    ...(withPr
      ? {
          pr: {
            prNumber: 99,
            title: "feat: update helper return",
            headSha: "prhead99",
            baseSha: "prbase98",
            changedFiles: ["src/b.ts"],
            diffs: { "src/b.ts": "@@ -1,3 +1,3 @@\n-  return 41;\n+  return 42;" },
          },
        }
      : {}),
  };
}

beforeEach(() => {
  ingestStub.mockReset();
  geminiGenerateStub.mockReset();
  app = createApp();
});

describe("Phase 7 End-to-End API Integration", () => {
  it("streams SSE stages on POST /api/ingest/stream and passes subpath", async () => {
    ingestStub.mockImplementation(async (_parsed, opts: { onProgress?: (e: unknown) => void; subpath?: string }) => {
      opts.onProgress?.({ stage: "fetching_metadata", label: "Fetching repo metadata" });
      opts.onProgress?.({ stage: "downloading_tarball", label: "Downloading tarball" });
      opts.onProgress?.({ stage: "filtering_files", label: "Filtering & line-stamping files" });
      return makeIngestionResult(false);
    });

    const res = await request(app)
      .post("/api/ingest/stream")
      .send({ url: "https://github.com/acme/demo", subpath: "src" });

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    expect(res.text).toContain("event: stage");
    expect(res.text).toContain("Fetching repo metadata");
    expect(res.text).toContain("event: complete");
    expect(res.text).toContain("budget:docs/huge.md");
    expect(ingestStub.mock.calls[0]?.[1]).toMatchObject({ subpath: "src" });
  });

  it("emits SSE error event with 429 status on GitHub rate limiting", async () => {
    ingestStub.mockRejectedValue(rateLimited("GitHub API rate limit exceeded"));

    const res = await request(app)
      .post("/api/ingest/stream")
      .send({ url: "https://github.com/acme/demo" });

    expect(res.status).toBe(200);
    expect(res.text).toContain("event: error");
    expect(res.text).toContain('"status":429');
  });

  it("runs ingest -> architecture -> ask -> pr-analysis with citation verification, schema retry, and stable prefix", async () => {
    ingestStub.mockResolvedValue(makeIngestionResult(true));

    const ingestRes = await request(app)
      .post("/api/ingest")
      .send({ url: "https://github.com/acme/demo/pull/99" });
    expect(ingestRes.status).toBe(200);
    const sessionId = ingestRes.body.sessionId as string;

    // 1. Architecture map: first attempt invalid JSON -> retries once and clamps out-of-bounds line
    geminiGenerateStub
      .mockResolvedValueOnce({
        text: "{bad json",
        usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 0, candidatesTokenCount: 5 },
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          repoSummary: "Exports helper and a.",
          techStack: ["TypeScript"],
          entryPoints: [
            {
              filePath: "src/a.ts",
              startLine: 1,
              endLine: 99, // clamped to 3
              symbol: "a",
              reason: "Entry module.",
            },
          ],
          nodes: [
            {
              id: "entry-a",
              label: "Entry A",
              layer: "frontend",
              summary: "Calls helper.",
              files: ["src/a.ts"],
              keyExports: ["a"],
            },
            {
              id: "helper-b",
              label: "Helper B",
              layer: "shared",
              summary: "Provides constant.",
              files: ["src/b.ts"],
              keyExports: ["helper"],
            },
          ],
          edges: [
            {
              id: "e1",
              source: "entry-a",
              target: "helper-b",
              relationship: "imports",
              dataFlow: "Imports helper().",
              evidence: [
                {
                  filePath: "src/missing.ts",
                  startLine: 1,
                  endLine: 2,
                  reason: "Fabricated citation",
                },
              ],
            },
          ],
        }),
        usageMetadata: { promptTokenCount: 120, cachedContentTokenCount: 0, candidatesTokenCount: 60 },
      });

    const archRes = await request(app).post(`/api/sessions/${sessionId}/architecture`);
    expect(archRes.status).toBe(200);
    expect(geminiGenerateStub).toHaveBeenCalledTimes(2);
    expect(archRes.body.architectureMap.entryPoints[0].endLine).toBe(3);
    expect(archRes.body.architectureMap.entryPoints[0].verified).toBe(true);
    expect(archRes.body.architectureMap.edges[0].evidence[0].verified).toBe(false);

    // 2. Ask endpoint: preserves stable prefix AND appends PR diff after corpus
    geminiGenerateStub.mockResolvedValueOnce({
      text: JSON.stringify({
        directAnswer: "Update helper in src/b.ts.",
        affectedModules: ["helper-b"],
        implementationSteps: [
          {
            stepNumber: 1,
            title: "Modify helper",
            description: "Adjust return value.",
            targetCitations: [
              { filePath: "src/b.ts", startLine: 1, endLine: 3, reason: "Helper body." },
            ],
          },
        ],
        edgeCases: ["Verify src/a.ts caller."],
      }),
      usageMetadata: { promptTokenCount: 140, cachedContentTokenCount: 110, candidatesTokenCount: 40 },
    });

    const askRes = await request(app)
      .post(`/api/sessions/${sessionId}/ask`)
      .send({ query: "Does this break src/a.ts?" });
    expect(askRes.status).toBe(200);
    expect(askRes.body.answer.implementationSteps[0].targetCitations[0].verified).toBe(true);

    // 3. PR analysis endpoint: reconciles changed files with architecture node IDs
    geminiGenerateStub.mockResolvedValueOnce({
      text: JSON.stringify({
        prNumber: 99,
        title: "feat: update helper return",
        summary: "Changes helper return value to 42.",
        changedFiles: ["src/b.ts"],
        affectedNodeIds: ["Entry A"],
        blastRadius: "medium",
        architecturalImpact: "Updates shared helper consumed by entry-a.",
        walkthroughSteps: [
          {
            title: "Verify helper return",
            explanation: "Check updated return value.",
            citation: { filePath: "src/b.ts", startLine: 1, endLine: 3, reason: "Updated helper" },
          },
        ],
      }),
      usageMetadata: { promptTokenCount: 160, cachedContentTokenCount: 120, candidatesTokenCount: 55 },
    });

    const prRes = await request(app).post(`/api/sessions/${sessionId}/pr-analysis`);
    expect(prRes.status).toBe(200);
    expect(prRes.body.analysis.affectedNodeIds).toEqual(["helper-b", "entry-a"]);
    expect(prRes.body.analysis.walkthroughSteps[0].citation.verified).toBe(true);

    // Verify prefix stability across architecture, ask, and pr-analysis Gemini calls
    const archCall = geminiGenerateStub.mock.calls[0]?.[0] as {
      contents: Array<{ parts: Array<{ text: string }> }>;
      config: { systemInstruction: string };
    };
    const askCall = geminiGenerateStub.mock.calls[2]?.[0] as typeof archCall;
    const prCall = geminiGenerateStub.mock.calls[3]?.[0] as typeof archCall;

    expect(askCall.config.systemInstruction).toBe(archCall.config.systemInstruction);
    expect(prCall.config.systemInstruction).toBe(archCall.config.systemInstruction);
    expect(askCall.contents[0]?.parts[0]?.text).toBe(archCall.contents[0]?.parts[0]?.text);
    expect(prCall.contents[0]?.parts[0]?.text).toBe(archCall.contents[0]?.parts[0]?.text);
    expect(askCall.contents[askCall.contents.length - 1]?.parts[0]?.text).toContain("=== PR DIFF");
  });
});
