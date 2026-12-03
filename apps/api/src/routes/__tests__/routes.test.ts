import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { IngestionResult } from "../../services/repoIngester.js";

const ingestStub = vi.hoisted(() => vi.fn());

vi.mock("../../services/repoIngester.js", () => ({
  ingestRepository: (parsed: unknown, opts: unknown) => ingestStub(parsed, opts),
}));

const { createApp } = await import("../../app.js");
const { sessionStore } = await import("../../store/sessionStore.js");

let app: Express;

const fakeResult: IngestionResult = {
  metadata: {
    owner: "o", repo: "r", defaultBranch: "main", description: null,
    language: "TypeScript", stars: 1, forks: 0, pushedAt: "now", headSha: "abc",
  },
  filesByPath: new Map([
    ["src/a.ts", { path: "src/a.ts", language: "TypeScript", lineCount: 1, charCount: 10, estimatedTokens: 3, content: "let a = 1" }],
  ]),
  corpus: "=== FILE: src/a.ts (1 lines) ===\nL0001: let a = 1",
  skippedFiles: [],
  stats: { fileCount: 1, totalLines: 1, estimatedTokens: 10, skippedCount: 0 },
  fileTree: ["src/a.ts"],
};

beforeEach(() => {
  ingestStub.mockReset();
  app = createApp();
});

describe("POST /api/ingest", () => {
  it("rejects an invalid body with 400", async () => {
    const res = await request(app).post("/api/ingest").send({ url: 123 });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("Validation failed");
  });

  it("rejects a non-GitHub URL with 400", async () => {
    const res = await request(app).post("/api/ingest").send({ url: "https://gitlab.com/a/b" });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.issues)).toContain("github");
  });

  it("returns a session for a valid ingest (ingester mocked)", async () => {
    ingestStub.mockResolvedValue(fakeResult);
    const res = await request(app).post("/api/ingest").send({ url: "https://github.com/o/r" });
    expect(res.status).toBe(200);
    expect(res.body.sessionId).toBeTruthy();
    expect(res.body.stats.fileCount).toBe(1);
    expect(res.body.fileTree).toEqual(["src/a.ts"]);
    expect(ingestStub).toHaveBeenCalledTimes(1);
  });

  it("propagates a 404 HttpError from the ingester", async () => {
    const { notFound } = await import("../../services/httpError.js");
    ingestStub.mockRejectedValue(notFound("Repository o/r not found"));
    const res = await request(app).post("/api/ingest").send({ url: "https://github.com/o/r" });
    expect(res.status).toBe(404);
  });
});

describe("GET /api/sessions/:id/file", () => {
  it("404s for an unknown session", async () => {
    const res = await request(app)
      .get("/api/sessions/00000000-0000-0000-0000-000000000000/file")
      .query({ path: "src/a.ts" });
    expect(res.status).toBe(404);
    expect(res.body.error).toContain("not found");
  });

  it("returns file content for a known session", async () => {
    ingestStub.mockResolvedValue(fakeResult);
    const ingestRes = await request(app).post("/api/ingest").send({ url: "https://github.com/o/r" });
    const sessionId = ingestRes.body.sessionId as string;
    expect(sessionStore.has(sessionId)).toBe(true);

    const res = await request(app)
      .get(`/api/sessions/${sessionId}/file`)
      .query({ path: "src/a.ts" });
    expect(res.status).toBe(200);
    expect(res.body.content).toBe("let a = 1");
    expect(res.body.lineCount).toBe(1);
  });

  it("404s for an unknown path in a known session", async () => {
    ingestStub.mockResolvedValue(fakeResult);
    const ingestRes = await request(app).post("/api/ingest").send({ url: "https://github.com/o/r" });
    const sessionId = ingestRes.body.sessionId as string;

    const res = await request(app)
      .get(`/api/sessions/${sessionId}/file`)
      .query({ path: "nope/missing.ts" });
    expect(res.status).toBe(404);
  });

  it("400s for path traversal", async () => {
    ingestStub.mockResolvedValue(fakeResult);
    const ingestRes = await request(app).post("/api/ingest").send({ url: "https://github.com/o/r" });
    const sessionId = ingestRes.body.sessionId as string;

    const res = await request(app)
      .get(`/api/sessions/${sessionId}/file`)
      .query({ path: "../etc/passwd" });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("traversal");
  });
});

describe("GET /api/sessions/:id/pr-diff", () => {
  it("400s when the session does not contain PR data", async () => {
    ingestStub.mockResolvedValue(fakeResult);
    const ingestRes = await request(app).post("/api/ingest").send({ url: "https://github.com/o/r" });
    const sessionId = ingestRes.body.sessionId as string;

    const res = await request(app)
      .get(`/api/sessions/${sessionId}/pr-diff`)
      .query({ path: "src/a.ts" });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("No PR data");
  });

  it("returns the unified diff for a changed file in a PR session", async () => {
    ingestStub.mockResolvedValue({
      ...fakeResult,
      pr: {
        prNumber: 12,
        title: "feat: update a",
        headSha: "head123",
        baseSha: "base123",
        changedFiles: ["src/a.ts"],
        diffs: { "src/a.ts": "@@ -1 +1 @@\n-let a = 1\n+let a = 2" },
      },
    });
    const ingestRes = await request(app)
      .post("/api/ingest")
      .send({ url: "https://github.com/o/r/pull/12" });
    const sessionId = ingestRes.body.sessionId as string;

    const res = await request(app)
      .get(`/api/sessions/${sessionId}/pr-diff`)
      .query({ path: "src/a.ts" });
    expect(res.status).toBe(200);
    expect(res.body.path).toBe("src/a.ts");
    expect(res.body.diff).toContain("+let a = 2");

    const missingRes = await request(app)
      .get(`/api/sessions/${sessionId}/pr-diff`)
      .query({ path: "src/not-changed.ts" });
    expect(missingRes.status).toBe(404);

    const traversalRes = await request(app)
      .get(`/api/sessions/${sessionId}/pr-diff`)
      .query({ path: "../secret" });
    expect(traversalRes.status).toBe(400);
  });
});