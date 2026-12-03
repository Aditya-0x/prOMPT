import { describe, expect, it } from "vitest";
import {
  ArchitectureEdgeSchema,
  ArchitectureMapSchema,
  ArchitectureNodeSchema,
  CitationSchema,
  HealthResponseSchema,
  ImplementQueryResponseSchema,
  ImplementationStepSchema,
  IngestRequestSchema,
  PrAnalysisSchema,
  PrDiffFileResponseSchema,
  RepoFileSchema,
  WalkthroughStepSchema,
  type Citation,
} from "./schemas.js";

/**
 * Deterministic pseudo-random generator (xorshift) so the property sweeps
 * are reproducible without any external PBT library.
 */
function makeRng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 0xffffffff;
  };
}

const IDENTIFIER_CHARS = "abcdefghijklmnopqrstuvwxyz-_.";
function randomIdentifier(rng: () => number, minLen = 1, maxLen = 20): string {
  const len = minLen + Math.floor(rng() * (maxLen - minLen + 1));
  let out = "";
  for (let i = 0; i < len; i++) {
    out += IDENTIFIER_CHARS[Math.floor(rng() * IDENTIFIER_CHARS.length)];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Property 1: Ingest URL grammar acceptance
// Validates: Requirements 3.2, 3.3, 3.4
// ---------------------------------------------------------------------------
describe("Property 1: Ingest URL grammar acceptance", () => {
  describe("accepts valid GitHub repo and PR URLs (specific cases)", () => {
    const validUrls = [
      "https://github.com/owner/repo",
      "https://github.com/owner/repo/",
      "https://github.com/owner-name/my.repo",
      "https://github.com/my_org/my_repo",
      "https://github.com/owner/repo/pull/1",
      "https://github.com/owner/repo/pull/999/",
    ];
    for (const url of validUrls) {
      it(`accepts ${url}`, () => {
        const result = IngestRequestSchema.safeParse({ url });
        expect(result.success).toBe(true);
      });
    }
  });

  describe("rejects invalid URLs (specific cases)", () => {
    const invalidUrls = [
      "http://github.com/owner/repo", // not https
      "https://gitlab.com/owner/repo", // other host
      "https://github.com/owner", // missing repo
      "https://github.com/owner/repo/pull/abc", // non-numeric PR
      "https://github.com/owner/repo/issues/1", // non-pull path
      "https://github.com", // bare host
      "https://github.com/", // bare host with slash
    ];
    for (const url of invalidUrls) {
      it(`rejects ${url}`, () => {
        const result = IngestRequestSchema.safeParse({ url });
        expect(result.success).toBe(false);
      });
    }
  });

  it("accepts random valid repo URLs across 100 generated cases", () => {
    const rng = makeRng(42);
    for (let i = 0; i < 100; i++) {
      const owner = randomIdentifier(rng, 1, 15);
      const repo = randomIdentifier(rng, 1, 15);
      const trailing = rng() > 0.5 ? "/" : "";
      const url = `https://github.com/${owner}/${repo}${trailing}`;
      const result = IngestRequestSchema.safeParse({ url });
      expect(result.success, `expected accept: ${url}`).toBe(true);
    }
  });

  it("accepts random valid PR URLs across 100 generated cases", () => {
    const rng = makeRng(1337);
    for (let i = 0; i < 100; i++) {
      const owner = randomIdentifier(rng, 1, 15);
      const repo = randomIdentifier(rng, 1, 15);
      const pr = 1 + Math.floor(rng() * 1_000_000);
      const trailing = rng() > 0.5 ? "/" : "";
      const url = `https://github.com/${owner}/${repo}/pull/${pr}${trailing}`;
      const result = IngestRequestSchema.safeParse({ url });
      expect(result.success, `expected accept: ${url}`).toBe(true);
    }
  });

  it("rejects random invalid hosts across 100 generated cases", () => {
    const rng = makeRng(7);
    const hosts = ["gitlab.com", "bitbucket.org", "example.com", "gitee.com", "sourceforge.net"];
    for (let i = 0; i < 100; i++) {
      const host = hosts[Math.floor(rng() * hosts.length)];
      const url = `https://${host}/${randomIdentifier(rng)}/${randomIdentifier(rng)}`;
      const result = IngestRequestSchema.safeParse({ url });
      expect(result.success, `expected reject: ${url}`).toBe(false);
    }
  });

  it("accepts optional branch and maxTokens alongside a valid URL", () => {
    const result = IngestRequestSchema.safeParse({
      url: "https://github.com/owner/repo",
      branch: "feature/x",
      maxTokens: 500_000,
    });
    expect(result.success).toBe(true);
  });

  it("rejects non-positive or non-integer maxTokens", () => {
    for (const maxTokens of [0, -1, 1.5]) {
      const result = IngestRequestSchema.safeParse({
        url: "https://github.com/owner/repo",
        maxTokens,
      });
      expect(result.success, `expected reject maxTokens=${maxTokens}`).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// Property 2: Citation line bounds
// Validates: Requirements 6.3 (and 6.1 boundary behavior)
// ---------------------------------------------------------------------------
describe("Property 2: Citation line bounds", () => {
  const base = { filePath: "src/index.ts", reason: "ref" };

  describe("boundary examples", () => {
    it("accepts s=1, e=1 (single line)", () => {
      expect(CitationSchema.safeParse({ ...base, startLine: 1, endLine: 1 }).success).toBe(true);
    });
    it("accepts s=1, e=100", () => {
      expect(CitationSchema.safeParse({ ...base, startLine: 1, endLine: 100 }).success).toBe(true);
    });
    it("rejects s=5, e=3 (endLine < startLine)", () => {
      expect(CitationSchema.safeParse({ ...base, startLine: 5, endLine: 3 }).success).toBe(false);
    });
    it("rejects s=0, e=5 (startLine < 1)", () => {
      expect(CitationSchema.safeParse({ ...base, startLine: 0, endLine: 5 }).success).toBe(false);
    });
    it("rejects s=1, e=0 (endLine < 1)", () => {
      expect(CitationSchema.safeParse({ ...base, startLine: 1, endLine: 0 }).success).toBe(false);
    });
  });

  it("accepts any positive int pair with s <= e across 100 generated cases", () => {
    const rng = makeRng(99);
    for (let i = 0; i < 100; i++) {
      const s = 1 + Math.floor(rng() * 10_000);
      const e = s + Math.floor(rng() * 10_000);
      const result = CitationSchema.safeParse({ ...base, startLine: s, endLine: e });
      expect(result.success, `expected accept s=${s} e=${e}`).toBe(true);
    }
  });

  it("rejects any pair violating bounds across 100 generated cases", () => {
    const rng = makeRng(1234);
    for (let i = 0; i < 100; i++) {
      const kind = i % 3;
      let s: number;
      let e: number;
      if (kind === 0) {
        // s < 1
        s = -Math.floor(rng() * 100);
        e = s + Math.floor(rng() * 50) + 1;
      } else if (kind === 1) {
        // e < 1
        e = -Math.floor(rng() * 100);
        s = e - Math.floor(rng() * 50);
      } else {
        // s > e (both positive)
        s = 1 + Math.floor(rng() * 1000);
        e = 1 + Math.floor(rng() * (s - 1 || 1));
      }
      const result = CitationSchema.safeParse({ ...base, startLine: s, endLine: e });
      expect(result.success, `expected reject s=${s} e=${e}`).toBe(false);
    }
  });

  it("rejects non-integer lines", () => {
    expect(CitationSchema.safeParse({ ...base, startLine: 1.5, endLine: 2 }).success).toBe(false);
    expect(CitationSchema.safeParse({ ...base, startLine: 1, endLine: 2.5 }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Property 3: Shared schema structural validity
// Validates: Requirements 4.1, 4.2, 5.1, 5.2, 5.3, 5.4, 7.1, 7.2, 7.3, 8.1, 8.2, 8.3, 9.1, 9.2
// ---------------------------------------------------------------------------
describe("Property 3: Shared schema structural validity", () => {
  const rng = makeRng(2025);

  const validCitation = (): Citation => {
    const s = 1 + Math.floor(rng() * 500);
    return {
      filePath: "src/mod.ts",
      startLine: s,
      endLine: s + Math.floor(rng() * 500),
      reason: "why",
    };
  };

  const validRepoFile = () => ({
    path: "src/a.ts",
    language: "typescript",
    lineCount: Math.floor(rng() * 500),
    charCount: Math.floor(rng() * 50_000),
    estimatedTokens: Math.floor(rng() * 10_000),
    content: "export const a = 1;\n",
  });

  const layers = ["frontend", "backend", "data", "infra", "shared", "external"] as const;

  const validNode = () => ({
    id: `node-${rng().toString(36).slice(2, 8)}`,
    label: "Module",
    layer: layers[Math.floor(rng() * layers.length)],
    summary: "does things",
    files: ["src/a.ts"],
    keyExports: ["a"],
  });

  const validEdge = () => ({
    id: `edge-${rng().toString(36).slice(2, 8)}`,
    source: "node-a",
    target: "node-b",
    relationship: "imports",
    dataFlow: "types",
    evidence: [validCitation()],
  });

  const validArchitectureMap = () => ({
    repoSummary: "A repo",
    techStack: ["typescript"],
    entryPoints: [validCitation()],
    nodes: [validNode(), validNode()],
    edges: [validEdge()],
  });

  const validImplementationStep = () => ({
    stepNumber: 1 + Math.floor(rng() * 10),
    title: "Do it",
    description: "how",
    targetCitations: [validCitation()],
  });

  const validImplementQueryResponse = () => ({
    directAnswer: "here",
    affectedModules: ["a"],
    implementationSteps: [validImplementationStep()],
    edgeCases: ["watch out"],
  });

  const validWalkthroughStep = () => ({
    title: "Step",
    explanation: "why",
    citation: validCitation(),
  });

  const blastRadii = ["low", "medium", "high"] as const;

  const validPrAnalysis = () => ({
    prNumber: 1 + Math.floor(rng() * 10_000),
    title: "A PR",
    summary: "changes stuff",
    changedFiles: ["src/a.ts"],
    affectedNodeIds: ["node-a"],
    blastRadius: blastRadii[Math.floor(rng() * blastRadii.length)],
    architecturalImpact: "minor",
    walkthroughSteps: [validWalkthroughStep()],
  });

  const validHealthResponse = () => ({
    status: "ok",
    version: "0.1.0",
    timestamp: new Date().toISOString(),
  });

  it("RepoFileSchema accepts valid payloads and rejects violations", () => {
    for (let i = 0; i < 20; i++) {
      const f = validRepoFile();
      expect(RepoFileSchema.safeParse(f).success).toBe(true);
    }
    expect(RepoFileSchema.safeParse({ ...validRepoFile(), path: "" }).success).toBe(false);
    expect(RepoFileSchema.safeParse({ ...validRepoFile(), lineCount: -1 }).success).toBe(false);
    expect(RepoFileSchema.safeParse({ ...validRepoFile(), charCount: 1.5 }).success).toBe(false);
    const { content, ...missingContent } = validRepoFile();
    expect(content).toBeDefined();
    expect(RepoFileSchema.safeParse(missingContent).success).toBe(false);
  });

  it("ArchitectureNodeSchema accepts valid layers and rejects invalid enums", () => {
    for (const layer of layers) {
      expect(ArchitectureNodeSchema.safeParse({ ...validNode(), layer }).success).toBe(true);
    }
    expect(
      ArchitectureNodeSchema.safeParse({ ...validNode(), layer: "not-a-layer" as never }).success,
    ).toBe(false);
    const { summary, ...missingSummary } = validNode();
    expect(summary).toBeDefined();
    expect(ArchitectureNodeSchema.safeParse(missingSummary).success).toBe(false);
  });

  it("ArchitectureEdgeSchema requires evidence citations", () => {
    for (let i = 0; i < 20; i++) {
      expect(ArchitectureEdgeSchema.safeParse(validEdge()).success).toBe(true);
    }
    expect(ArchitectureEdgeSchema.safeParse({ ...validEdge(), evidence: [] }).success).toBe(true);
    const badEvidence = [{ filePath: "x", startLine: 10, endLine: 2, reason: "bad" }];
    expect(ArchitectureEdgeSchema.safeParse({ ...validEdge(), evidence: badEvidence }).success).toBe(false);
    const { source, ...missingSource } = validEdge();
    expect(source).toBeDefined();
    expect(ArchitectureEdgeSchema.safeParse(missingSource).success).toBe(false);
  });

  it("ArchitectureMapSchema accepts valid maps and rejects missing fields", () => {
    for (let i = 0; i < 20; i++) {
      expect(ArchitectureMapSchema.safeParse(validArchitectureMap()).success).toBe(true);
    }
    const { repoSummary, ...missing } = validArchitectureMap();
    expect(repoSummary).toBeDefined();
    expect(ArchitectureMapSchema.safeParse(missing).success).toBe(false);
  });

  it("ImplementationStepSchema enforces positive step numbers", () => {
    for (let i = 0; i < 20; i++) {
      expect(ImplementationStepSchema.safeParse(validImplementationStep()).success).toBe(true);
    }
    expect(ImplementationStepSchema.safeParse({ ...validImplementationStep(), stepNumber: 0 }).success).toBe(false);
    const { title, ...missing } = validImplementationStep();
    expect(title).toBeDefined();
    expect(ImplementationStepSchema.safeParse(missing).success).toBe(false);
  });

  it("ImplementQueryResponseSchema accepts valid answers and rejects missing directAnswer", () => {
    for (let i = 0; i < 20; i++) {
      expect(ImplementQueryResponseSchema.safeParse(validImplementQueryResponse()).success).toBe(true);
    }
    const { directAnswer, ...missing } = validImplementQueryResponse();
    expect(directAnswer).toBeDefined();
    expect(ImplementQueryResponseSchema.safeParse(missing).success).toBe(false);
  });

  it("WalkthroughStepSchema requires a citation with valid line bounds", () => {
    for (let i = 0; i < 20; i++) {
      expect(WalkthroughStepSchema.safeParse(validWalkthroughStep()).success).toBe(true);
    }
    const badCitation = { filePath: "x", startLine: 5, endLine: 1, reason: "bad" };
    expect(WalkthroughStepSchema.safeParse({ ...validWalkthroughStep(), citation: badCitation }).success).toBe(false);
    const { citation, ...missing } = validWalkthroughStep();
    expect(citation).toBeDefined();
    expect(WalkthroughStepSchema.safeParse(missing).success).toBe(false);
  });

  it("PrAnalysisSchema accepts valid blast radii and rejects invalid enums", () => {
    for (const r of blastRadii) {
      expect(PrAnalysisSchema.safeParse({ ...validPrAnalysis(), blastRadius: r }).success).toBe(true);
    }
    expect(
      PrAnalysisSchema.safeParse({ ...validPrAnalysis(), blastRadius: "huge" as never }).success,
    ).toBe(false);
    expect(PrAnalysisSchema.safeParse({ ...validPrAnalysis(), prNumber: 0 }).success).toBe(false);
    const { title, ...missing } = validPrAnalysis();
    expect(title).toBeDefined();
    expect(PrAnalysisSchema.safeParse(missing).success).toBe(false);
  });

  it("HealthResponseSchema accepts only status 'ok' and ISO timestamps", () => {
    for (let i = 0; i < 20; i++) {
      expect(HealthResponseSchema.safeParse(validHealthResponse()).success).toBe(true);
    }
    expect(HealthResponseSchema.safeParse({ ...validHealthResponse(), status: "down" as never }).success).toBe(false);
    expect(HealthResponseSchema.safeParse({ ...validHealthResponse(), timestamp: "not-a-date" }).success).toBe(false);
    expect(HealthResponseSchema.safeParse({ ...validHealthResponse(), timestamp: "2025-01-01" }).success).toBe(false);
    const { version, ...missing } = validHealthResponse();
    expect(version).toBeDefined();
    expect(HealthResponseSchema.safeParse(missing).success).toBe(false);
  });

  it("PrDiffFileResponseSchema validates non-empty path and diff text", () => {
    expect(
      PrDiffFileResponseSchema.safeParse({ path: "src/index.ts", diff: "+export const x = 1;" })
        .success,
    ).toBe(true);
    expect(PrDiffFileResponseSchema.safeParse({ path: "", diff: "x" }).success).toBe(false);
  });
});
