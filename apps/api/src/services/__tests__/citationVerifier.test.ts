import { describe, expect, it } from "vitest";
import type { Citation, RepoFile } from "@repo-lens/shared";
import { verifyCitations, verifyAndFilterCitations, resolveFilePath } from "../citationVerifier.js";

function makeFile(path: string, lineCount: number): RepoFile {
  const content = Array.from({ length: lineCount }, (_, i) => `line ${i + 1}`).join("\n");
  return {
    path,
    language: "TypeScript",
    lineCount,
    charCount: content.length,
    estimatedTokens: Math.ceil(content.length / 4),
    content,
  };
}

const filesByPath = new Map<string, RepoFile>([
  ["src/index.ts", makeFile("src/index.ts", 50)],
  ["src/Components/App.tsx", makeFile("src/Components/App.tsx", 120)],
  ["README.md", makeFile("README.md", 10)],
]);

const baseCitation = {
  reason: "test citation",
  symbol: "run",
};

describe("resolveFilePath", () => {
  it("resolves exact paths", () => {
    expect(resolveFilePath("src/index.ts", filesByPath)).toBe("src/index.ts");
  });

  it("resolves case-insensitively", () => {
    expect(resolveFilePath("SRC/INDEX.TS", filesByPath)).toBe("src/index.ts");
    expect(resolveFilePath("src/components/app.tsx", filesByPath)).toBe("src/Components/App.tsx");
  });

  it("strips leading slashes and normalizes backslashes", () => {
    expect(resolveFilePath("/src/index.ts", filesByPath)).toBe("src/index.ts");
    expect(resolveFilePath("\\src\\index.ts", filesByPath)).toBe("src/index.ts");
  });

  it("returns null for hallucinated paths", () => {
    expect(resolveFilePath("src/does-not-exist.ts", filesByPath)).toBeNull();
    expect(resolveFilePath("made/up/path.py", filesByPath)).toBeNull();
  });
});

describe("verifyCitations", () => {
  it("verifies an exact, in-bounds citation and resolves the path", () => {
    const [c] = verifyCitations(
      [{ ...baseCitation, filePath: "src/index.ts", startLine: 10, endLine: 20 }],
      filesByPath,
    );
    expect(c.verified).toBe(true);
    expect(c.filePath).toBe("src/index.ts");
    expect(c.startLine).toBe(10);
    expect(c.endLine).toBe(20);
  });

  it("normalizes case and leading slash to the canonical path", () => {
    const [c] = verifyCitations(
      [{ ...baseCitation, filePath: "/src/components/app.tsx", startLine: 1, endLine: 5 }],
      filesByPath,
    );
    expect(c.verified).toBe(true);
    expect(c.filePath).toBe("src/Components/App.tsx");
  });

  it("clamps out-of-bounds ranges to the file's lineCount", () => {
    const [c] = verifyCitations(
      [{ ...baseCitation, filePath: "README.md", startLine: 5, endLine: 999 }],
      filesByPath,
    );
    expect(c.verified).toBe(true);
    expect(c.endLine).toBe(10);
  });

  it("clamps startLine beyond lineCount", () => {
    const [c] = verifyCitations(
      [{ ...baseCitation, filePath: "README.md", startLine: 500, endLine: 600 }],
      filesByPath,
    );
    // start clamped to 10, end clamped to >= start and <= 10
    expect(c.startLine).toBe(10);
    expect(c.endLine).toBe(10);
  });

  it("marks hallucinated file paths as verified:false without throwing", () => {
    const [c] = verifyCitations(
      [{ ...baseCitation, filePath: "totally/fake.ts", startLine: 1, endLine: 3 }],
      filesByPath,
    );
    expect(c.verified).toBe(false);
  });

  it("returns one output per input, mixed batch", () => {
    const out = verifyCitations(
      [
        { ...baseCitation, filePath: "src/index.ts", startLine: 1, endLine: 4 },
        { ...baseCitation, filePath: "fake.ts", startLine: 1, endLine: 4 },
      ],
      filesByPath,
    );
    expect(out).toHaveLength(2);
    expect(out[0]?.verified).toBe(true);
    expect(out[1]?.verified).toBe(false);
  });
});

describe("verifyAndFilterCitations", () => {
  it("keeps only verified citations", () => {
    const kept = verifyAndFilterCitations(
      [
        { ...baseCitation, filePath: "src/index.ts", startLine: 1, endLine: 4 },
        { ...baseCitation, filePath: "fake.ts", startLine: 1, endLine: 4 },
        { ...baseCitation, filePath: "README.md", startLine: 2, endLine: 2 },
      ],
      filesByPath,
    );
    expect(kept).toHaveLength(2);
    expect(kept.every((c: Citation) => c.verified === true)).toBe(true);
  });
});