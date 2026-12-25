import express from "express";
import { healthRouter } from "./routes/health.js";
import { ingestRouter } from "./routes/ingest.js";
import { sessionsRouter } from "./routes/sessions.js";
import { analysisRouter } from "./routes/analysis.js";
import { errorHandler } from "./middleware/errorHandler.js";

export function createApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/health", healthRouter);
  app.use("/api/ingest", ingestRouter);
  app.use("/api/sessions", sessionsRouter);
  app.use("/api/sessions", analysisRouter);
  app.use(errorHandler);
  return app;
}

/** Resolve the listen port from an environment-like object. */
export function resolvePort(env: { PORT?: string | undefined }): number {
  const parsed = Number(env.PORT);
  if (env.PORT !== undefined && Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  return 4000;
}

export default createApp();