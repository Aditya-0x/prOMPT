import { describe, expect, it } from "vitest";
import fc from "fast-check";
import type { RepoFile } from "@repo-lens/shared";
import { compileCorpus, orderFiles } from "../corpusCompiler.js";
import { resolveMaxTokens } from "../../services/repoIngester.js";

function makeFile(path: string, content: string): RepoFile {
  return {
    path,
    language: "Text",
    lineCount: content.length === 0 ? 0 : content.split("\n").length,
    charCount: content.length,
    estimatedTokens: Math.ceil(content.length / 4),
    content,
  };
}

describe("compileCorpus", () => {
  it("orders root configs first, then src, then the rest, each alphabetical", () => {
    const files = [
      makeFile("zzz/readme-ish.ts", "a"),
      makeFile("src/zeta.ts", "b"),
      makeFile("package.json", "c"),
      makeFile("src/alpha.ts", "d"),
      makeFile("docs/guide.md", "e"),
    ];
    const ordered = orderFiles(files).map((f) => f.path);
    expect(ordered).toEqual(["package.json", "src/alpha.ts", "src/zeta.ts", "docs/guide.md", "zzz/readme-ish.ts"]);
  });

  it("is deterministic and order-independent (confluence)", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.stringMatching(/^(src|docs|cfg)\/[a-z]{1,6}\.ts$/), { minLength: 1, maxLength: 12 }),
        (paths) => {
          const files = paths.map((p) => makeFile(p, `content of ${p}\nsecond line`));
          const first = compileCorpus({ files: [...files], maxTokens: 1_000_000 });
          const shuffled = [...files].reverse();
          const second = compileCorpus({ files: shuffled, maxTokens: 1_000_000 });
          expect(second.corpus).toBe(first.corpus);
        },
      ),
      { numRuns: 50 },
    );
  });

  it("estimates tokens as ceil(chars/4)", () => {
    const corpus = compileCorpus({ files: [makeFile("a.ts", "abcd".repeat(10))], maxTokens: 1_000_000 });
    expect(corpus.stats.estimatedTokens).toBe(Math.ceil(corpus.corpus.length / 4));
  });

  it("truncates under the budget and records budget: skips", () => {
    // 40_000 chars = 10,000 tokens. Budget = 1 token.
    const big = makeFile("src/big.ts", "x".repeat(40_000));
    const out = compileCorpus({ files: [big], maxTokens: 1 });
    expect(out.skippedFiles).toContain("budget:src/big.ts");
    expect(out.includedFiles).not.toContain("src/big.ts");
    expect(out.stats.estimatedTokens).toBeLessThanOrEqual(1);
  });

  it("includes smaller files even when a large file exceeds the budget", () => {
    const big = makeFile("src/big.ts", "x".repeat(40_000));
    const small = makeFile("src/small.ts", "y".repeat(40)); // ~10 tokens
    const out = compileCorpus({ files: [big, small], maxTokens: 50 });
    expect(out.includedFiles).toContain("src/small.ts");
    expect(out.skippedFiles).toContain("budget:src/big.ts");
  });

  it("includes priority entry-point files before filler when budget is tight", () => {
    // Each file is small enough to fit at ~20 tokens; budget covers 2.
    const content = "y".repeat(60); // ~15 tokens stamped
    const config = makeFile("package.json", content);
    const entry = makeFile("src/index.ts", content);
    const filler = makeFile("docs/guide.md", content);
    const out = compileCorpus({ files: [filler, entry, config], maxTokens: 60 });
    // Both config and entry should be included; filler should not.
    expect(out.includedFiles).toContain("package.json");
    expect(out.includedFiles).toContain("src/index.ts");
    expect(out.stats.estimatedTokens).toBeLessThanOrEqual(60);
  });

  it("resolves budget order: request > env > default", () => {
    expect(resolveMaxTokens(1000, "9999")).toBe(1000);
    expect(resolveMaxTokens(undefined, "9999")).toBe(9999);
    expect(resolveMaxTokens(undefined, undefined)).toBe(850_000);
    expect(resolveMaxTokens(undefined, "garbage")).toBe(850_000);
  });
});