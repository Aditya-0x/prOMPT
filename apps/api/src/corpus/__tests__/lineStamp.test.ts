import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { stampFile } from "../lineStamp.js";

describe("stampFile", () => {
  it("formats a two-line file exactly", () => {
    expect(stampFile("src/a.ts", "import x\nexport = x")).toBe(
      "=== FILE: src/a.ts (2 lines) ===\nL0001: import x\nL0002: export = x",
    );
  });

  it("stamps an empty file as a 0-line header only", () => {
    expect(stampFile("empty.txt", "")).toBe("=== FILE: empty.txt (0 lines) ===");
  });

  it("zero-pads line numbers to 4 digits", () => {
    const content = Array.from({ length: 12 }, (_, i) => `line${i + 1}`).join("\n");
    const stamped = stampFile("f.txt", content);
    expect(stamped).toContain("\nL0012: line12");
    expect(stamped).not.toContain("L0013:");
  });

  it("preserves every content line in order with the exact prefix grammar", () => {
    fc.assert(
      fc.property(fc.array(fc.stringMatching(/^[a-z0-9]{1,10}$/), { minLength: 0, maxLength: 30 }), (lines) => {
        const content = lines.join("\n");
        const stamped = stampFile("p.ts", content);
        const outLines = stamped.split("\n");
        expect(outLines[0]).toBe(`=== FILE: p.ts (${lines.length} lines) ===`);
        expect(outLines).toHaveLength(1 + lines.length);
        for (let i = 0; i < lines.length; i++) {
          expect(outLines[i + 1]).toBe(`L${String(i + 1).padStart(4, "0")}: ${lines[i]}`);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("falls back to natural width beyond 9999 lines", () => {
    const content = Array.from({ length: 10001 }, () => "x").join("\n");
    const stamped = stampFile("big.txt", content);
    expect(stamped).toContain("\nL10001: x");
  });
});