import { ThinkingLevel } from "@google/genai";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ArchitectureMapSchema } from "@repo-lens/shared";
import {
  buildStablePrefix,
  createGeminiClient,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GEMINI_THINKING_LEVEL,
  resolveGeminiModel,
  resolveThinkingLevel,
  toResponseSchema,
} from "../geminiClient.js";
import type { Session } from "../../store/sessionStore.js";

function makeSession(corpus: string): Session {
  return {
    sessionId: "test-session",
    createdAt: 0,
    lastAccessedAt: 0,
    metadata: {
      owner: "o", repo: "r", defaultBranch: "main", description: null,
      language: "TS", stars: 0, forks: 0, pushedAt: "now", headSha: "abc",
    },
    filesByPath: new Map(),
    corpus,
    architectureMap: null,
  };
}

describe("buildStablePrefix", () => {
  const corpus = "=== FILE: src/a.ts (2 lines) ===\nL0001: hello\nL0002: world";

  it("returns byte-identical output across two calls on the same session", () => {
    const session = makeSession(corpus);
    const first = buildStablePrefix(session);
    const second = buildStablePrefix(session);
    expect(first.systemInstruction).toBe(second.systemInstruction);
    expect(first.corpusContent).toBe(second.corpusContent);
    expect(first.systemInstruction).toContain("RepoLens");
    expect(first.corpusContent).toBe(corpus);
  });

  it("is byte-identical across two separately constructed sessions with the same corpus", () => {
    // Simulates different request lifecycles (different timestamps, ids) with
    // the same ingested repository state.
    const first = buildStablePrefix(makeSession(corpus));
    const second = buildStablePrefix(makeSession(corpus));
    expect(first.systemInstruction).toBe(second.systemInstruction);
    expect(first.corpusContent).toBe(second.corpusContent);
    expect(Buffer.from(first.systemInstruction).equals(Buffer.from(second.systemInstruction))).toBe(true);
    expect(Buffer.from(first.corpusContent).equals(Buffer.from(second.corpusContent))).toBe(true);
  });

  it("contains no timestamps or session identifiers in the system instruction", () => {
    const prefix = buildStablePrefix(makeSession(corpus));
    // The system instruction must be pure static text — no ISO dates, no session ids.
    expect(prefix.systemInstruction).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(prefix.systemInstruction).not.toContain("test-session");
    expect(prefix.systemInstruction).not.toMatch(/\d{10,}/); // unix-ish timestamps
  });

  it("changes only when the corpus changes", () => {
    const a = buildStablePrefix(makeSession(corpus));
    const b = buildStablePrefix(makeSession(corpus + "\n\n=== FILE: src/b.ts (1 lines) ===\nL0001: x"));
    expect(a.corpusContent).not.toBe(b.corpusContent);
    expect(a.systemInstruction).toBe(b.systemInstruction); // instruction stays static
  });
});

describe("createGeminiClient schema validation retry", () => {
  const DemoSchema = z.object({
    answer: z.string().min(1),
    count: z.number().int().positive(),
  });

  it("retries once with explicit Zod validation feedback while keeping cached prefix unchanged", async () => {
    const session = makeSession("=== FILE: src/a.ts (1 lines) ===\nL0001: export const x = 1;");
    const generateContent = vi
      .fn()
      .mockResolvedValueOnce({
        text: JSON.stringify({ answer: "", count: -2 }),
        usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 0, candidatesTokenCount: 10 },
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({ answer: "Valid answer", count: 3 }),
        usageMetadata: { promptTokenCount: 140, cachedContentTokenCount: 95, candidatesTokenCount: 12 },
      });

    const client = createGeminiClient("gemini-2.5-pro", generateContent);
    const result = await client.generateStructured({
      session,
      userTurn: "Summarize x",
      schema: DemoSchema,
    });

    expect(generateContent).toHaveBeenCalledTimes(2);
    expect(result.json).toEqual({ answer: "Valid answer", count: 3 });
    expect(result.usage.cachedContentTokenCount).toBe(95);

    const firstCall = generateContent.mock.calls[0]?.[0];
    const secondCall = generateContent.mock.calls[1]?.[0];
    expect(firstCall.config.systemInstruction).toBe(secondCall.config.systemInstruction);
    expect(firstCall.contents[0]).toEqual(secondCall.contents[0]); // corpus prefix identical
    const retryFeedback = secondCall.contents[secondCall.contents.length - 1]?.parts[0]?.text;
    expect(retryFeedback).toContain("failed schema validation");
    expect(retryFeedback).toContain("answer");
    expect(retryFeedback).toContain("count");
  });

  it("throws upstream HttpError(502) when retry also fails schema validation", async () => {
    const session = makeSession("=== FILE: src/a.ts (1 lines) ===\nL0001: export const x = 1;");
    const generateContent = vi.fn().mockResolvedValue({
      text: JSON.stringify({ answer: "", count: 0 }),
      usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 0, candidatesTokenCount: 10 },
    });

    const client = createGeminiClient("gemini-2.5-pro", generateContent);
    await expect(
      client.generateStructured({
        session,
        userTurn: "Summarize x",
        schema: DemoSchema,
      }),
    ).rejects.toMatchObject({ status: 502 });
    expect(generateContent).toHaveBeenCalledTimes(2);
  });

  it("inlines all schemas without $ref and sends config.responseJsonSchema", async () => {
    const schemaJson = toResponseSchema(ArchitectureMapSchema);
    expect(JSON.stringify(schemaJson)).not.toContain('"$ref"');

    const session = makeSession("=== FILE: src/a.ts (1 lines) ===\nL0001: export const x = 1;");
    const generateContent = vi.fn().mockResolvedValueOnce({
      text: JSON.stringify({ answer: "Ok", count: 1 }),
      usageMetadata: { promptTokenCount: 10, cachedContentTokenCount: 0, candidatesTokenCount: 5 },
    });

    const client = createGeminiClient(DEFAULT_GEMINI_MODEL, generateContent);
    await client.generateStructured({
      session,
      userTurn: "Summarize x",
      schema: DemoSchema,
    });

    const sentConfig = generateContent.mock.calls[0]?.[0]?.config;
    expect(sentConfig.responseJsonSchema).toEqual(toResponseSchema(DemoSchema));
    expect("responseSchema" in sentConfig).toBe(false);
    expect(sentConfig.thinkingConfig).toEqual({
      thinkingLevel: DEFAULT_GEMINI_THINKING_LEVEL,
    });
  });

  it("applies thinkingConfig only to Gemini 4 models and clamps MINIMAL to LOW", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(DEFAULT_GEMINI_THINKING_LEVEL).toBe(ThinkingLevel.LOW);
    expect(resolveThinkingLevel(undefined)).toBe(ThinkingLevel.LOW);
    expect(resolveThinkingLevel("MEDIUM")).toBe(ThinkingLevel.MEDIUM);
    expect(resolveThinkingLevel("high")).toBe(ThinkingLevel.HIGH);
    expect(resolveThinkingLevel("invalid")).toBe(ThinkingLevel.LOW);
    warnSpy.mockRestore();

    const session = makeSession("=== FILE: src/a.ts (1 lines) ===\nL0001: export const x = 1;");
    const generateContent = vi.fn().mockResolvedValue({
      text: JSON.stringify({ answer: "Ok", count: 1 }),
      usageMetadata: { promptTokenCount: 10, cachedContentTokenCount: 0, candidatesTokenCount: 5 },
    });

    const clampedClient = createGeminiClient("gemini-4-hydrogen", generateContent, {
      thinkingLevel: ThinkingLevel.MINIMAL,
    });
    await clampedClient.generateStructured({ session, userTurn: "x", schema: DemoSchema });
    expect(generateContent.mock.calls[0]?.[0]?.config.thinkingConfig).toEqual({
      thinkingLevel: ThinkingLevel.LOW,
    });

    const legacyClient = createGeminiClient("gemini-3.5-flash-lite", generateContent);
    await legacyClient.generateStructured({ session, userTurn: "x", schema: DemoSchema });
    expect(generateContent.mock.calls[1]?.[0]?.config.thinkingConfig).toBeUndefined();
  });

  it("retries transient 503 overload errors and resolves deprecated models safely", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(resolveGeminiModel(undefined)).toBe("gemini-4-hydrogen");
    expect(resolveGeminiModel("gemini-2.5-pro")).toBe("gemini-4-hydrogen");
    expect(resolveGeminiModel("gemini-4-argon")).toBe("gemini-4-hydrogen");
    expect(resolveGeminiModel("gemini-4-carbon")).toBe("gemini-4-carbon");
    warnSpy.mockRestore();

    const session = makeSession("=== FILE: src/a.ts (1 lines) ===\nL0001: export const x = 1;");
    const generateContent = vi
      .fn()
      .mockRejectedValueOnce(new Error('{"error":{"code":503,"status":"UNAVAILABLE"}}'))
      .mockResolvedValueOnce({
        text: JSON.stringify({ answer: "Recovered", count: 2 }),
        usageMetadata: { promptTokenCount: 10, cachedContentTokenCount: 0, candidatesTokenCount: 5 },
      });

    const client = createGeminiClient("gemini-4-hydrogen", generateContent);
    const result = await client.generateStructured({
      session,
      userTurn: "Summarize x",
      schema: DemoSchema,
    });
    expect(generateContent).toHaveBeenCalledTimes(2);
    expect(result.json).toEqual({ answer: "Recovered", count: 2 });
  });

  it("falls back to secondary model when primary stays overloaded (503) and reuses healthy fallback", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const session = makeSession("=== FILE: src/a.ts (1 lines) ===\nL0001: export const x = 1;");
    const generateContent = vi.fn(async ({ model }: { model: string }) => {
      if (model === "primary-busy") {
        throw new Error('{"error":{"code":503,"status":"UNAVAILABLE"}}');
      }
      return {
        text: JSON.stringify({ answer: `Served by ${model}`, count: 4 }),
        usageMetadata: { promptTokenCount: 20, cachedContentTokenCount: 15, candidatesTokenCount: 5 },
      };
    });

    const client = createGeminiClient("primary-busy", generateContent, {
      fallbackModels: ["fallback-ready"],
      retryDelaysMs: [0],
    });

    const first = await client.generateStructured({
      session,
      userTurn: "First ask",
      schema: DemoSchema,
    });
    expect(first.json).toEqual({ answer: "Served by fallback-ready", count: 4 });

    // Next call while cooldown is active jumps directly to fallback-ready (keeping prefix cache hot).
    const callsBeforeSecond = generateContent.mock.calls.length;
    const second = await client.generateStructured({
      session,
      userTurn: "Second ask",
      schema: DemoSchema,
    });
    expect(second.json).toEqual({ answer: "Served by fallback-ready", count: 4 });
    expect(generateContent.mock.calls.length - callsBeforeSecond).toBe(1);
    expect(generateContent.mock.calls[callsBeforeSecond]?.[0]?.model).toBe("fallback-ready");
    warnSpy.mockRestore();
  });
});