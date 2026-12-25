import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, "../../../packages/shared/src/schemas.ts");
const destDir = path.resolve(here, "../src/shared");
const dest = path.join(destDir, "schemas.ts");

mkdirSync(destDir, { recursive: true });
copyFileSync(src, dest);
