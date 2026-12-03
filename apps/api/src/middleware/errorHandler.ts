import type { ErrorRequestHandler } from "express";
import { HttpError } from "../services/httpError.js";

type ZodLike = { name: string; issues?: unknown[] };

function isZodError(err: unknown): err is ZodLike & { issues: unknown[] } {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as ZodLike).name === "ZodError" &&
    Array.isArray((err as ZodLike).issues)
  );
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (isZodError(err)) {
    res.status(400).json({ error: "Validation failed", issues: err.issues });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  const message = err instanceof Error ? err.message : "Internal server error";
  res.status(500).json({ error: message });
};