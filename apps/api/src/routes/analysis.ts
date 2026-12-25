import { Router, type NextFunction, type Request, type Response } from "express";
import {
  ConnectionsRequestSchema,
  AskRequestSchema,
} from "../shared/schemas.js";
import { notFound, badRequest } from "../services/httpError.js";
import { geminiClientFromEnv, type GeminiClient } from "../services/geminiClient.js";
import { generateArchitectureMap } from "../services/architectureAnalyzer.js";
import { explainModuleConnection } from "../services/connectionExplorer.js";
import { answerImplementationQuery } from "../services/implementationQA.js";
import { analyzePullRequest } from "../services/prAnalyzer.js";
import { sessionStore, type Session } from "../store/sessionStore.js";

export const analysisRouter = Router();

async function requireSession(req: Request): Promise<Session> {
  const sessionId = typeof req.params["sessionId"] === "string" ? req.params["sessionId"] : "";
  const session = await sessionStore.getAsync(sessionId);
  if (!session) {
    throw notFound(`Session ${sessionId} not found`);
  }
  return session;
}

function requireClient(): GeminiClient {
  return geminiClientFromEnv(process.env);
}

analysisRouter.post(
  "/:sessionId/architecture",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const session = await requireSession(req);
      const client = requireClient();
      const { architectureMap, usage } = await generateArchitectureMap(session, client);
      res.status(200).json({ architectureMap, usage });
    } catch (error) {
      next(error);
    }
  },
);

analysisRouter.post(
  "/:sessionId/connections",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = ConnectionsRequestSchema.parse(req.body);
      const session = await requireSession(req);
      const client = requireClient();
      const { connection, usage } = await explainModuleConnection(
        session,
        body.sourceNodeId,
        body.targetNodeId,
        body.question,
        client,
      );
      res.status(200).json({ connection, usage });
    } catch (error) {
      next(error);
    }
  },
);

analysisRouter.post(
  "/:sessionId/ask",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = AskRequestSchema.parse(req.body);
      const session = await requireSession(req);
      const client = requireClient();
      const { answer, usage } = await answerImplementationQuery(
        session,
        body.query,
        body.history ?? [],
        client,
      );
      res.status(200).json({ answer, usage });
    } catch (error) {
      next(error);
    }
  },
);

analysisRouter.post(
  "/:sessionId/pr-analysis",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const session = await requireSession(req);
      if (!session.pr) {
        throw badRequest("No PR data in session");
      }
      const client = requireClient();
      const { analysis, usage } = await analyzePullRequest(session, client);
      res.status(200).json({ analysis, usage });
    } catch (error) {
      next(error);
    }
  },
);