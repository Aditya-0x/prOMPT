import {
  ArchitectureResponseSchema,
  AskResponseSchema,
  ConnectionsResponseSchema,
  FileContentResponseSchema,
  HealthResponseSchema,
  IngestResponseSchema,
  IngestSseErrorEventSchema,
  IngestSseStageEventSchema,
  PrAnalysisResponseSchema,
  PrDiffFileResponseSchema,
  type ArchitectureResponse,
  type AskRequest,
  type AskResponse,
  type ConnectionsRequest,
  type ConnectionsResponse,
  type FileContentResponse,
  type HealthResponse,
  type IngestRequest,
  type IngestResponse,
  type IngestSseStageEvent,
  type PrAnalysisResponse,
  type PrDiffFileResponse,
} from "@repo-lens/shared";
import type { ZodSchema } from "zod";

const baseUrl = import.meta.env.VITE_API_URL ?? "";

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function readErrorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown; issues?: Array<{ message?: unknown }> };
    if (typeof body.error === "string" && body.error.length > 0) {
      if (Array.isArray(body.issues) && body.issues.length > 0) {
        const firstIssue = body.issues[0];
        if (typeof firstIssue?.message === "string" && firstIssue.message.length > 0) {
          return `${body.error}: ${firstIssue.message}`;
        }
      }
      return body.error;
    }
  } catch {
    // Fall through to HTTP status text.
  }
  return res.statusText || `Request failed (${res.status})`;
}

async function requestJson<T>(
  path: string,
  schema: ZodSchema<T>,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  if (!res.ok) {
    throw new ApiError(res.status, await readErrorMessage(res));
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new ApiError(res.status, "Malformed JSON response from server");
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new ApiError(res.status, `Unexpected server payload: ${parsed.error.message}`);
  }

  return parsed.data;
}

export function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return requestJson("/api/health", HealthResponseSchema, { signal });
}

export function ingestRepository(
  payload: IngestRequest,
  signal?: AbortSignal,
): Promise<IngestResponse> {
  return requestJson("/api/ingest", IngestResponseSchema, {
    method: "POST",
    body: JSON.stringify(payload),
    signal,
  });
}

function parseSseFrame(frame: string): { event: string; data: string } | null {
  let event = "message";
  const dataLines: string[] = [];
  for (const rawLine of frame.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(":")) continue;
    if (rawLine.startsWith("event:")) {
      event = rawLine.slice("event:".length).trim();
    } else if (rawLine.startsWith("data:")) {
      dataLines.push(rawLine.slice("data:".length).trimStart());
    }
  }
  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join("\n") };
}

/**
 * Stream repository ingestion via SSE (`POST /api/ingest/stream`), emitting
 * stage updates as they arrive, with automatic fallback if the server responds
 * with standard JSON.
 */
export async function streamIngestRepository(
  payload: IngestRequest,
  onStage: (stage: IngestSseStageEvent) => void,
  signal?: AbortSignal,
): Promise<IngestResponse> {
  const res = await fetch(`${baseUrl}/api/ingest/stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!res.ok) {
    // If stream route is unavailable (e.g. legacy 404), fall back cleanly to JSON /api/ingest.
    if (res.status === 404) {
      return ingestRepository(payload, signal);
    }
    throw new ApiError(res.status, await readErrorMessage(res));
  }

  const contentType = res.headers?.get("content-type") ?? "";
  if (contentType.includes("application/json") || !res.body || typeof res.body.getReader !== "function") {
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new ApiError(res.status, "Malformed JSON response from server");
    }
    const parsed = IngestResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new ApiError(res.status, `Unexpected server payload: ${parsed.error.message}`);
    }
    return parsed.data;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed: IngestResponse | null = null;

  const handleFrame = (rawFrame: string) => {
    const frame = parseSseFrame(rawFrame);
    if (!frame) return;

    let payloadJson: unknown;
    try {
      payloadJson = JSON.parse(frame.data);
    } catch {
      return;
    }

    if (frame.event === "stage") {
      const parsedStage = IngestSseStageEventSchema.safeParse(payloadJson);
      if (parsedStage.success) {
        onStage(parsedStage.data);
      }
      return;
    }

    if (frame.event === "error") {
      const parsedErr = IngestSseErrorEventSchema.safeParse(payloadJson);
      if (parsedErr.success) {
        throw new ApiError(parsedErr.data.status, parsedErr.data.error);
      }
      throw new ApiError(502, "Ingestion stream reported an error");
    }

    if (frame.event === "complete") {
      const parsedComplete = IngestResponseSchema.safeParse(payloadJson);
      if (!parsedComplete.success) {
        throw new ApiError(502, `Unexpected SSE complete payload: ${parsedComplete.error.message}`);
      }
      completed = parsedComplete.data;
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: !done });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const f of frames) {
        handleFrame(f);
      }
    }
    if (done) break;
  }

  if (buffer.trim().length > 0) {
    handleFrame(buffer);
  }

  if (!completed) {
    throw new ApiError(502, "Ingestion stream ended without a completion payload");
  }
  return completed;
}

export function generateArchitecture(
  sessionId: string,
  signal?: AbortSignal,
): Promise<ArchitectureResponse> {
  return requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/architecture`, ArchitectureResponseSchema, {
    method: "POST",
    body: JSON.stringify({}),
    signal,
  });
}

export function explainConnection(
  sessionId: string,
  payload: ConnectionsRequest,
  signal?: AbortSignal,
): Promise<ConnectionsResponse> {
  return requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/connections`, ConnectionsResponseSchema, {
    method: "POST",
    body: JSON.stringify(payload),
    signal,
  });
}

export function askImplementation(
  sessionId: string,
  payload: AskRequest,
  signal?: AbortSignal,
): Promise<AskResponse> {
  return requestJson(`/api/sessions/${encodeURIComponent(sessionId)}/ask`, AskResponseSchema, {
    method: "POST",
    body: JSON.stringify(payload),
    signal,
  });
}

export function fetchSessionFile(
  sessionId: string,
  filePath: string,
  signal?: AbortSignal,
): Promise<FileContentResponse> {
  const query = new URLSearchParams({ path: filePath }).toString();
  return requestJson(
    `/api/sessions/${encodeURIComponent(sessionId)}/file?${query}`,
    FileContentResponseSchema,
    { signal },
  );
}

export function analyzePullRequest(
  sessionId: string,
  signal?: AbortSignal,
): Promise<PrAnalysisResponse> {
  return requestJson(
    `/api/sessions/${encodeURIComponent(sessionId)}/pr-analysis`,
    PrAnalysisResponseSchema,
    {
      method: "POST",
      body: JSON.stringify({}),
      signal,
    },
  );
}

export function fetchPrFileDiff(
  sessionId: string,
  filePath: string,
  signal?: AbortSignal,
): Promise<PrDiffFileResponse> {
  const query = new URLSearchParams({ path: filePath }).toString();
  return requestJson(
    `/api/sessions/${encodeURIComponent(sessionId)}/pr-diff?${query}`,
    PrDiffFileResponseSchema,
    { signal },
  );
}
