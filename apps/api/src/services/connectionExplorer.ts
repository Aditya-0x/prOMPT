import {
  ConnectionExplanationSchema,
  type ConnectionExplanation,
  type UsageMetrics,
} from "../shared/schemas.js";
import { upstream } from "./httpError.js";
import { verifyCitations } from "./citationVerifier.js";
import type { GeminiClient } from "./geminiClient.js";
import type { Session } from "../store/sessionStore.js";

export async function explainModuleConnection(
  session: Session,
  sourceNodeId: string,
  targetNodeId: string,
  question: string | undefined,
  client: GeminiClient,
): Promise<{ connection: ConnectionExplanation; usage: UsageMetrics }> {
  const questionPart = question ? `\n\nSpecific question to focus on: ${question}` : "";
  const prompt = `Given the codebase corpus above, explain in detail how the architectural
module "${sourceNodeId}" interacts with module "${targetNodeId}".${questionPart}

Trace the exact interaction path: function calls, import chains, shared types,
API routes, state flows, or event handlers — whatever applies in this codebase.

Return JSON with:
- sourceNodeId: "${sourceNodeId}"
- targetNodeId: "${targetNodeId}"
- question: (the question if provided, else omit)
- explanation: 2–4 sentence high-level description of the relationship
- steps: ordered list of interaction steps, each with a description and 1–3
  file:line citations proving that step in the corpus
- directImports: list of exact import statements (as strings) that cross the boundary`;

  const { json, usage } = await client.generateStructured({
    session,
    userTurn: prompt,
    schema: ConnectionExplanationSchema,
  });

  const parsed = ConnectionExplanationSchema.safeParse(json);
  if (!parsed.success) {
    throw upstream(`Gemini returned an invalid connection explanation: ${parsed.error.message}`);
  }

  const conn = parsed.data;
  const verifiedSteps = conn.steps.map((step) => ({
    ...step,
    citations: verifyCitations(step.citations, session.filesByPath),
  }));

  return { connection: { ...conn, steps: verifiedSteps }, usage };
}