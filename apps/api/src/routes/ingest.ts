import { Router, type NextFunction, type Request, type Response } from "express";
import {
  IngestRequestSchema,
  type IngestResponse,
  type IngestSseErrorEvent,
  type IngestSseStageEvent,
} from "../shared/schemas.js";
import { parseGitHubUrl } from "../services/githubUrlParser.js";
import { ingestRepository, type IngestionResult } from "../services/repoIngester.js";
import { gitHubConfigFromEnv } from "../services/githubClient.js";
import { HttpError } from "../services/httpError.js";
import { sessionStore } from "../store/sessionStore.js";

export const ingestRouter = Router();

async function createIngestResponse(result: IngestionResult): Promise<IngestResponse> {
  const session = await sessionStore.createAsync({
    metadata: result.metadata,
    filesByPath: result.filesByPath,
    corpus: result.corpus,
    pr: result.pr,
    architectureMap: null,
  });

  return {
    sessionId: session.sessionId,
    repo: result.metadata,
    pr: result.pr,
    stats: result.stats,
    fileTree: result.fileTree,
    skippedFiles: result.skippedFiles,
  };
}

function writeSseEvent(res: Response, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

ingestRouter.post("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = IngestRequestSchema.parse(req.body);
    const parsed = parseGitHubUrl(body.url);

    const result = await ingestRepository(parsed, {
      branch: body.branch,
      subpath: body.subpath,
      maxTokens: body.maxTokens,
      config: gitHubConfigFromEnv(process.env),
    });

    res.status(200).json(await createIngestResponse(result));
  } catch (error) {
    next(error);
  }
});

ingestRouter.post("/stream", async (req: Request, res: Response, next: NextFunction) => {
  let body: ReturnType<typeof IngestRequestSchema.parse>;
  let parsed: ReturnType<typeof parseGitHubUrl>;
  try {
    body = IngestRequestSchema.parse(req.body);
    parsed = parseGitHubUrl(body.url);
  } catch (error) {
    next(error);
    return;
  }

  let closed = false;
  res.on("close", () => {
    closed = true;
  });

  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  try {
    const result = await ingestRepository(parsed, {
      branch: body.branch,
      subpath: body.subpath,
      maxTokens: body.maxTokens,
      config: gitHubConfigFromEnv(process.env),
      onProgress: (stageEvent: IngestSseStageEvent) => {
        if (!closed) {
          writeSseEvent(res, "stage", stageEvent);
        }
      },
    });

    if (!closed) {
      writeSseEvent(res, "complete", await createIngestResponse(result));
      res.end();
    }
  } catch (error) {
    if (!closed) {
      const status = error instanceof HttpError ? error.status : 500;
      const message = error instanceof Error ? error.message : "Internal server error";
      const payload: IngestSseErrorEvent = { status, error: message };
      writeSseEvent(res, "error", payload);
      res.end();
    }
  }
});
