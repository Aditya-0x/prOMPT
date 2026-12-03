import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  shouldIncludeFile,
  defaultFilterRules,
  DEFAULT_MAX_FILE_BYTES,
  buildGitignoreMatcher,
  NOISE_DIRS,
} from "../fileFilter.js";

const plainTextFile = { path: "src/index.ts", sizeBytes: 100, isDirectory: false };

describe("shouldIncludeFile", () => {
  it("includes a normal source file", () => {
    expect(shouldIncludeFile(plainTextFile, defaultFilterRules())).toBe(true);
  });

  it("rejects files inside each noise directory", () => {
    for (const dir of NOISE_DIRS) {
      expect(
        shouldIncludeFile(
          { path: `${dir}/a.ts`, sizeBytes: 10, isDirectory: false },
          defaultFilterRules(),
        ),
        `expected ${dir}/a.ts to be excluded`,
      ).toBe(false);
    }
  });

  it("includes a file not in a noise directory", () => {
    expect(
      shouldIncludeFile(
        { path: "src/app.ts", sizeBytes: 10, isDirectory: false },
        defaultFilterRules(),
      ),
    ).toBe(true);
  });

  it("rejects lockfiles", () => {
    for (const name of ["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "poetry.lock"]) {
      expect(
        shouldIncludeFile({ path: name, sizeBytes: 10, isDirectory: false }, defaultFilterRules()),
        `expected ${name} to be excluded`,
      ).toBe(false);
    }
  });

  it("rejects minified files", () => {
    expect(
      shouldIncludeFile({ path: "public/app.min.js", sizeBytes: 10, isDirectory: false }, defaultFilterRules()),
    ).toBe(false);
  });

  it("rejects binary assets by extension (case-insensitive)", () => {
    for (const ext of ["png", "PDF", "woff2", "exe"]) {
      expect(
        shouldIncludeFile({ path: `assets/logo.${ext}`, sizeBytes: 10, isDirectory: false }, defaultFilterRules()),
        `expected .${ext} to be excluded`,
      ).toBe(false);
    }
  });

  it("includes at exactly the size limit and excludes one byte above", () => {
    expect(
      shouldIncludeFile(
        { path: "big.ts", sizeBytes: DEFAULT_MAX_FILE_BYTES, isDirectory: false },
        defaultFilterRules(),
      ),
    ).toBe(true);
    expect(
      shouldIncludeFile(
        { path: "big.ts", sizeBytes: DEFAULT_MAX_FILE_BYTES + 1, isDirectory: false },
        defaultFilterRules(),
      ),
    ).toBe(false);
  });

  it("rejects gitignored paths", () => {
    const rules = defaultFilterRules(["coverage/", "*.log"]);
    expect(
      shouldIncludeFile({ path: "coverage/index.html", sizeBytes: 10, isDirectory: false }, rules),
    ).toBe(false);
    expect(
      shouldIncludeFile({ path: "debug.log", sizeBytes: 10, isDirectory: false }, rules),
    ).toBe(false);
    expect(
      shouldIncludeFile({ path: "src/app.ts", sizeBytes: 10, isDirectory: false }, rules),
    ).toBe(true);
  });

  it("is the conjunction of all rules for arbitrary non-noise paths", () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/), { minLength: 1, maxLength: 4 }),
        fc.integer({ min: 0, max: 400 * 1024 }),
        (segments, size) => {
          const path = segments.join("/");
          const result = shouldIncludeFile(
            { path, sizeBytes: size, isDirectory: false },
            defaultFilterRules(),
          );
          const hasNoise = segments.some((s) => NOISE_DIRS.has(s));
          const base = segments[segments.length - 1] ?? "";
          const isLock = ["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "poetry.lock"].includes(base);
          const isMin = /\.min\./.test(base);
          const binary = /\.(png|jpg|jpeg|gif|webp|svg|ico|bmp|pdf|zip|gz|tar|7z|rar|woff|woff2|ttf|otf|eot|mp3|mp4|webm|mov|avi|exe|dll|so|dylib|bin|class|jar|wasm|psd|sketch)$/i.test(base);
          const tooBig = size > DEFAULT_MAX_FILE_BYTES;
          expect(result).toBe(!(hasNoise || isLock || isMin || binary || tooBig));
        },
      ),
      { numRuns: 200 },
    );
  });

  it("buildGitignoreMatcher honours patterns", () => {
    const matcher = buildGitignoreMatcher(["secrets.txt", "temp/"]);
    expect(matcher("secrets.txt")).toBe(true);
    expect(matcher("temp/foo.ts")).toBe(true);
    expect(matcher("src/main.ts")).toBe(false);
  });
});