import { Router } from "express";
import { HealthResponseSchema, type HealthResponse } from "../shared/schemas.js";

export const API_VERSION = "0.1.0";

export const healthRouter = Router();

healthRouter.get("/", (_req, res) => {
  const payload: HealthResponse = {
    status: "ok",
    version: API_VERSION,
    timestamp: new Date().toISOString(),
  };
  // Parse (not just type-assert) so the wire contract is enforced at runtime.
  const validated = HealthResponseSchema.parse(payload);
  res.status(200).json(validated);
});