import { Router, type NextFunction, type Request, type Response } from "express";
import {
  FileContentResponseSchema,
  PrDiffFileResponseSchema,
} from "../shared/schemas.js";
import { badRequest, notFound } from "../services/httpError.js";
import { sessionStore, type Session } from "../store/sessionStore.js";

export const sessionsRouter = Router();

async function requireSession(req: Request): Promise<Session> {
  const sessionId = typeof req.params["sessionId"] === "string" ? req.params["sessionId"] : "";
  const session = await sessionStore.getAsync(sessionId);
  if (!session) {
    throw notFound(`Session ${sessionId} not found`);
  }
  return session;
}

/** Normalize a repo-relative POSIX path and reject traversal attempts. */
function normalizeRepoPath(rawPath: string): string {
  let normalized: string;
  try {
    normalized = decodeURIComponent(rawPath).replace(/\\/g, "/").replace(/^\/+/, "");
  } catch {
    throw badRequest(`Invalid path encoding: ${rawPath}`);
  }
  const segments = normalized.split("/").filter((s) => s.length > 0 && s !== ".");
  if (segments.some((s) => s === "..")) {
    throw badRequest("Path traversal is not allowed");
  }
  const joined = segments.join("/");
  if (!joined) {
    throw badRequest("Missing file path query parameter");
  }
  return joined;
}

sessionsRouter.get("/:sessionId/file", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const session = await requireSession(req);
    const rawPath = typeof req.query.path === "string" ? req.query.path : "";
    const normalized = normalizeRepoPath(rawPath);

    const file = session.filesByPath.get(normalized);
    if (!file) {
      throw notFound(`File ${normalized} not found in session`);
    }

    res.status(200).json(
      FileContentResponseSchema.parse({ content: file.content, lineCount: file.lineCount }),
    );
  } catch (error) {
    next(error);
  }
});

sessionsRouter.get("/:sessionId/pr-diff", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const session = await requireSession(req);
    if (!session.pr) {
      throw badRequest("No PR data in session");
    }

    const rawPath = typeof req.query.path === "string" ? req.query.path : "";
    const normalized = normalizeRepoPath(rawPath);

    let resolvedPath: string | null = null;
    let diff: string | undefined;

    if (Object.prototype.hasOwnProperty.call(session.pr.diffs, normalized)) {
      resolvedPath = normalized;
      diff = session.pr.diffs[normalized];
    } else {
      const lower = normalized.toLowerCase();
      for (const [key, value] of Object.entries(session.pr.diffs)) {
        if (key.toLowerCase() === lower) {
          resolvedPath = key;
          diff = value;
          break;
        }
      }
    }

    if (resolvedPath === null || diff === undefined) {
      throw notFound(`Diff for ${normalized} not found in PR #${session.pr.prNumber}`);
    }

    res.status(200).json(PrDiffFileResponseSchema.parse({ path: resolvedPath, diff }));
  } catch (error) {
    next(error);
  }
});
