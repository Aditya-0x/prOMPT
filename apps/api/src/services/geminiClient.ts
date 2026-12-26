import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import type { ZodError, ZodSchema } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { badRequest, upstream } from "./httpError.js";
import type { ConversationTurn, UsageMetrics } from "../shared/schemas.js";
import type { Session } from "../store/sessionStore.js";

export const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen";

export const DEFAULT_GEMINI_THINKING_LEVEL: ThinkingLevel = ThinkingLevel.LOW;

const GEMINI_4_MODEL_RE = /^gemini-4-/i;

/**
 * Resolve the configured thinking level for models that accept
 * `thinkingConfig.thinkingLevel`. Defaults to `ThinkingLevel.LOW` because
 * `gemini-4-hydrogen` defaults to `HIGH`, which can exceed serverless timeouts
 * on large codebases.
 */
export function resolveThinkingLevel(requested?: string): ThinkingLevel {
  const normalized = requested?.trim().toLowerCase();
  if (!normalized) {
    return DEFAULT_GEMINI_THINKING_LEVEL;
  }
  switch (normalized) {
    case "minimal":
      return ThinkingLevel.MINIMAL;
    case "low":
      return ThinkingLevel.LOW;
    case "medium":
      return ThinkingLevel.MEDIUM;
    case "high":
      return ThinkingLevel.HIGH;
    default:
      console.warn(
        `[RepoLens] Unknown GEMINI_THINKING_LEVEL "${requested}"; falling back to "${DEFAULT_GEMINI_THINKING_LEVEL}".`,
      );
      return DEFAULT_GEMINI_THINKING_LEVEL;
  }
}

const DEPRECATED_GEMINI_MODEL_RE =
  /^gemini-(?:1\.5|2\.0|2\.5)-|^gemini-4-argon$/i;

/**
 * Resolve the configured Gemini model, substituting deprecated legacy models
 * (`gemini-2.5-*`, `gemini-2.0-*`, `gemini-1.5-*`, `gemini-4-argon`) with
 * `DEFAULT_GEMINI_MODEL` (`gemini-4-hydrogen`).
 */
export function resolveGeminiModel(requested?: string): string {
  const trimmed = requested?.trim();
  if (!trimmed) {
    return DEFAULT_GEMINI_MODEL;
  }
  if (DEPRECATED_GEMINI_MODEL_RE.test(trimmed)) {
    console.warn(
      `[RepoLens] Configured GEMINI_MODEL "${trimmed}" is deprecated; substituting "${DEFAULT_GEMINI_MODEL}".`,
    );
    return DEFAULT_GEMINI_MODEL;
  }
  return trimmed;
}

/**
 * The static system instruction. 100% deterministic — no timestamps, no
 * session-identifiers, no mutable data. The corpus block is also stable
 * per session, so [systemInstruction, corpusContent] forms a cacheable
 * prefix for Gemini's implicit context caching.
 */
function buildSystemInstruction(): string {
  return [
    "You are RepoLens, an expert software architect analyzing an entire codebase.",
    "The codebase is provided as a line-numbered corpus. Every file block starts",
    "with '=== FILE: <path> (<n> lines) ===' followed by lines prefixed 'L####:'.",
    "",
    "Rules you must follow in every answer:",
    "1. Ground EVERY structural claim in the corpus. Cite exact locations as",
    "   filePath:startLine-endLine, where filePath is the exact corpus path and",
    "   the line numbers refer to the L-numbers in the corpus.",
    "2. Never invent files, symbols, or line numbers. If evidence is missing,",
    "   say so explicitly instead of guessing.",
    "3. Respond with JSON only, matching the requested schema exactly.",
    "4. Use concrete technical language: name functions, types, routes, and",
    "   modules as they appear in the corpus.",
    "",
    "Citation format for every citation object:",
    '- filePath: string (exact corpus path)',
    "- startLine, endLine: integers (1-based, endLine >= startLine)",
    "- symbol: optional string (the function/type/route the evidence refers to)",
    "- reason: string (why this location supports the claim)",
  ].join("\n");
}

export interface StablePrefix {
  systemInstruction: string;
  corpusContent: string;
}

/**
 * Build the cacheable prefix for a session. For a given corpus string the
 * result is always byte-identical, across calls, processes, and restarts.
 */
export function buildStablePrefix(session: Session): StablePrefix {
  return {
    systemInstruction: buildSystemInstruction(),
    corpusContent: session.corpus,
  };
}

function asUsage(usage: unknown): UsageMetrics {
  const u = (usage ?? {}) as Record<string, unknown>;
  const num = (v: unknown): number =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0;
  return {
    promptTokenCount: num(u.promptTokenCount),
    cachedContentTokenCount: num(u.cachedContentTokenCount),
    candidatesTokenCount: num(u.candidatesTokenCount),
  };
}

const responseSchemaCache = new WeakMap<ZodSchema, Record<string, unknown>>();

/**
 * Convert a Zod schema to an inlined JSON Schema (no `$ref` pointers) for
 * Gemini's `responseJsonSchema` configuration field, memoized per schema object.
 */
export function toResponseSchema(schema: ZodSchema): Record<string, unknown> {
  const cached = responseSchemaCache.get(schema);
  if (cached) return cached;
  const converted = zodToJsonSchema(schema, {
    target: "jsonSchema7",
    $refStrategy: "none",
  }) as Record<string, unknown>;
  responseSchemaCache.set(schema, converted);
  return converted;
}

export interface GeminiClient {
  readonly model: string;
  generateStructured(options: {
    session: Session;
    userTurn: string;
    history?: ConversationTurn[];
    schema: ZodSchema;
  }): Promise<{ json: unknown; usage: UsageMetrics }>;
}

export type GenerateContentFn = (params: {
  model: string;
  contents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }>;
  config: {
    systemInstruction: string;
    responseMimeType: string;
    responseJsonSchema: Record<string, unknown>;
    thinkingConfig?: { thinkingLevel: ThinkingLevel };
  };
}) => Promise<{ text?: string; usageMetadata?: unknown }>;

function isTransientOverloadError(cause: unknown): boolean {
  const msg = cause instanceof Error ? cause.message : String(cause);
  return /\b503\b|"code"\s*:\s*503|UNAVAILABLE|high demand|overloaded/i.test(msg);
}

const DEFAULT_FALLBACK_MODELS: readonly string[] = [
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
];
const TRANSIENT_RETRY_DELAYS_MS = [400] as const;
const OVERLOAD_COOLDOWN_MS = 120_000;
const overloadedUntilByModel = new Map<string, number>();

export interface GeminiClientOptions {
  fallbackModels?: readonly string[];
  retryDelaysMs?: readonly number[];
  thinkingLevel?: ThinkingLevel;
}

function orderCandidatesByCooldown(candidates: readonly string[]): string[] {
  const now = Date.now();
  const ready: string[] = [];
  const cooling: string[] = [];
  for (const candidate of candidates) {
    if (ready.includes(candidate) || cooling.includes(candidate)) continue;
    const until = overloadedUntilByModel.get(candidate) ?? 0;
    if (until > now) {
      cooling.push(candidate);
    } else {
      ready.push(candidate);
    }
  }
  return [...ready, ...cooling];
}

function formatZodFeedback(error: ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
    .join("; ");
}

/**
 * Create a GeminiClient backed by a generateContent callable.
 * Validates structured JSON against the requested Zod schema and performs
 * 1 automatic retry with explicit schema-error feedback while keeping the
 * cacheable [systemInstruction, corpusContent] prefix byte-identical.
 */
export function createGeminiClient(
  model: string,
  generateContent: GenerateContentFn,
  options: GeminiClientOptions = {},
): GeminiClient {
  const rawCandidates = [model, ...(options.fallbackModels ?? [])];
  const retryDelays = options.retryDelaysMs ?? TRANSIENT_RETRY_DELAYS_MS;
  const thinkingLevel = options.thinkingLevel ?? DEFAULT_GEMINI_THINKING_LEVEL;

  return {
    model,
    async generateStructured({ session, userTurn, history = [], schema }) {
      const prefix = buildStablePrefix(session);
      const responseSchema = toResponseSchema(schema);

      const baseContents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> = [
        { role: "user", parts: [{ text: prefix.corpusContent }] },
        ...history.map((turn) => ({
          role: turn.role,
          parts: [{ text: turn.text }],
        })),
        { role: "user", parts: [{ text: userTurn }] },
      ];

      const callModel = async (
        contents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }>,
      ) => {
        const candidates =
          rawCandidates.length > 1 ? orderCandidatesByCooldown(rawCandidates) : rawCandidates;
        let lastOverloadError: unknown;

        for (let idx = 0; idx < candidates.length; idx++) {
          const activeModel = candidates[idx];
          for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
            try {
              const config: {
                systemInstruction: string;
                responseMimeType: string;
                responseJsonSchema: Record<string, unknown>;
                thinkingConfig?: { thinkingLevel: ThinkingLevel };
              } = {
                systemInstruction: prefix.systemInstruction,
                responseMimeType: "application/json",
                responseJsonSchema: responseSchema,
              };
              if (GEMINI_4_MODEL_RE.test(activeModel)) {
                // Gemini 4 models reject MINIMAL; clamp to LOW.
                config.thinkingConfig = {
                  thinkingLevel:
                    thinkingLevel === ThinkingLevel.MINIMAL
                      ? ThinkingLevel.LOW
                      : thinkingLevel,
                };
              }
              const startedAt = Date.now();
              const response = await generateContent({
                model: activeModel,
                contents,
                config,
              });
              const elapsedMs = Date.now() - startedAt;
              const u = asUsage(response.usageMetadata);
              console.info(
                `[RepoLens] gemini ok model=${activeModel} ms=${elapsedMs} prompt=${u.promptTokenCount} cached=${u.cachedContentTokenCount} out=${u.candidatesTokenCount}`,
              );
              return response;
            } catch (cause) {
              if (!isTransientOverloadError(cause)) {
                throw upstream(
                  `Gemini request failed: ${cause instanceof Error ? cause.message : "unknown error"}`,
                );
              }
              lastOverloadError = cause;
              const delayMs = retryDelays[attempt];
              if (delayMs !== undefined) {
                await new Promise((resolve) => setTimeout(resolve, delayMs));
                continue;
              }
              if (candidates.length > 1) {
                overloadedUntilByModel.set(activeModel, Date.now() + OVERLOAD_COOLDOWN_MS);
                const nextModel = candidates[idx + 1];
                if (nextModel) {
                  console.warn(
                    `[RepoLens] Model "${activeModel}" overloaded (503); falling back to "${nextModel}".`,
                  );
                }
              }
            }
          }
        }

        throw upstream(
          `Gemini request failed: ${lastOverloadError instanceof Error ? lastOverloadError.message : "model unavailable"}`,
        );
      };

      const validateAttempt = (
        text: string,
      ): { ok: true; data: unknown } | { ok: false; feedback: string } => {
        if (text.length === 0) {
          return { ok: false, feedback: "Response was empty; expected non-empty JSON." };
        }
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(text);
        } catch {
          return { ok: false, feedback: "Output was not valid JSON." };
        }
        const validated = schema.safeParse(parsedJson);
        if (!validated.success) {
          return { ok: false, feedback: formatZodFeedback(validated.error) };
        }
        return { ok: true, data: validated.data };
      };

      const firstResponse = await callModel(baseContents);
      const firstText = firstResponse.text ?? "";
      const firstResult = validateAttempt(firstText);
      if (firstResult.ok) {
        return { json: firstResult.data, usage: asUsage(firstResponse.usageMetadata) };
      }
      console.warn(`[RepoLens] gemini schema retry: ${firstResult.feedback}`);

      // Retry once with explicit schema-error feedback appended after the cached prefix.
      const retryContents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> = [
        ...baseContents,
        ...(firstText.length > 0
          ? [{ role: "model" as const, parts: [{ text: firstText }] }]
          : []),
        {
          role: "user",
          parts: [
            {
              text: `Your previous JSON response failed schema validation: ${firstResult.feedback}\nFix all validation errors and return valid JSON matching the requested schema exactly.`,
            },
          ],
        },
      ];

      const retryResponse = await callModel(retryContents);
      const retryText = retryResponse.text ?? "";
      const retryResult = validateAttempt(retryText);
      if (!retryResult.ok) {
        throw upstream(`Gemini structured output failed schema validation: ${retryResult.feedback}`);
      }

      return { json: retryResult.data, usage: asUsage(retryResponse.usageMetadata) };
    },
  };
}

/** Build a GeminiClient from environment variables. */
export function geminiClientFromEnv(env: NodeJS.ProcessEnv): GeminiClient {
  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey) {
    throw badRequest("GEMINI_API_KEY is not configured");
  }
  const model = resolveGeminiModel(env.GEMINI_MODEL);
  const thinkingLevel = resolveThinkingLevel(env.GEMINI_THINKING_LEVEL);
  const ai = new GoogleGenAI({ apiKey });

  return createGeminiClient(
    model,
    (params) => ai.models.generateContent(params),
    {
      fallbackModels: DEFAULT_FALLBACK_MODELS.filter((m) => m !== model),
      thinkingLevel,
    },
  );
}
