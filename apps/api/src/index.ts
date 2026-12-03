import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp, resolvePort } from "./app.js";

function loadWorkspaceEnv(): void {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "../../../.env"),
    path.resolve(process.cwd(), ".env"),
  ];
  for (const envPath of candidates) {
    if (existsSync(envPath)) {
      process.loadEnvFile(envPath);
      break;
    }
  }
}

loadWorkspaceEnv();

const app = createApp();

if (!process.env.VERCEL) {
  const port = resolvePort(process.env);
  app.listen(port, () => {
    console.log(`RepoLens API listening on :${port}`);
  });
}

export default app;
