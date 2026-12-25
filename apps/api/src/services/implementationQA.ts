import {
  ImplementQueryResponseSchema,
  type ImplementQueryResponse,
  type ConversationTurn,
  type UsageMetrics,
} from "../shared/schemas.js";
import { upstream } from "./httpError.js";
import { verifyCitations } from "./citationVerifier.js";
import { formatPrDiff } from "./prAnalyzer.js";
import type { GeminiClient } from "./geminiClient.js";
import type { Session } from "../store/sessionStore.js";

export async function answerImplementationQuery(
  session: Session,
  query: string,
  history: ConversationTurn[],
  client: GeminiClient,
): Promise<{ answer: ImplementQueryResponse; usage: UsageMetrics }> {
  // Append PR diff AFTER the cached corpus prefix and prior history so implicit caching stays intact.
  const prContextBlock = session.pr ? `${formatPrDiff(session)}\n\n` : "";
  const prompt = `${prContextBlock}Based on the codebase corpus above${
    session.pr ? " and the active PR diff above" : ""
  }, answer this implementation question:

${query}

Return JSON with:
- directAnswer: 2–4 sentence direct answer naming the exact module(s)/files to touch
- affectedModules: list of module names or file paths that must be changed
- implementationSteps: ordered list (each with stepNumber, title, description, and
  targetCitations pointing to the specific lines in existing files to modify or add near)
- edgeCases: list of edge cases, existing tests, or related areas to review`;

  const { json, usage } = await client.generateStructured({
    session,
    userTurn: prompt,
    history,
    schema: ImplementQueryResponseSchema,
  });

  const parsed = ImplementQueryResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw upstream(`Gemini returned an invalid implementation answer: ${parsed.error.message}`);
  }

  const answer = parsed.data;
  const verifiedSteps = answer.implementationSteps.map((step) => ({
    ...step,
    targetCitations: verifyCitations(step.targetCitations, session.filesByPath),
  }));

  return { answer: { ...answer, implementationSteps: verifiedSteps }, usage };
}
