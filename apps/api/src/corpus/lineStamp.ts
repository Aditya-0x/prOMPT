/**
 * Render one file's content in the canonical line-stamped format:
 *
 *   === FILE: path/to/file.ts (120 lines) ===
 *   L0001: <line 1 content>
 *   L0002: <line 2 content>
 *
 * Line numbers are 1-based, zero-padded to 4 digits; files with more than
 * 9999 lines fall back to natural width. Empty files emit only the header
 * with "(0 lines)". No trailing newline after the last stamped line.
 */
export function stampFile(path: string, content: string): string {
  const lines = content.length === 0 ? [] : content.split("\n");
  const header = `=== FILE: ${path} (${lines.length} lines) ===`;
  if (lines.length === 0) {
    return header;
  }
  const stamped = lines.map((line, index) => `L${pad4(index + 1)}: ${line}`);
  return [header, ...stamped].join("\n");
}

function pad4(n: number): string {
  return n < 10000 ? String(n).padStart(4, "0") : String(n);
}