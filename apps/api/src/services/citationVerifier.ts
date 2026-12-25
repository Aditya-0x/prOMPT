import type { Citation, RepoFile } from "../shared/schemas.js";

export type FileLookup = Map<string, RepoFile>;

/**
 * Resolve a citation's filePath against the session's filesByPath map.
 * Tries the exact path, then case-insensitive, then leading-slash-stripped
 * variants. Returns the canonical repo-relative path, or null when the
 * path does not exist in the ingested corpus.
 */
export function resolveFilePath(filePath: string, filesByPath: FileLookup): string | null {
  const trimmed = filePath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (filesByPath.has(trimmed)) return trimmed;

  const lower = trimmed.toLowerCase();
  for (const key of filesByPath.keys()) {
    if (key.toLowerCase() === lower) return key;
  }
  return null;
}

/**
 * Verify a batch of citations against the ingested repository index.
 * - Resolves the file path (exact, case-insensitive, or leading-slash-normalised).
 * - Clamps out-of-bounds line ranges to the file's actual lineCount.
 * - Sets verified:true only when the file exists and the (possibly clamped)
 *   range is within the file's real bounds.
 * Never throws; returns one output citation per input citation.
 */
export function verifyCitations(citations: Citation[], filesByPath: FileLookup): Citation[] {
  return citations.map((citation) => {
    const resolvedPath = resolveFilePath(citation.filePath, filesByPath);
    if (resolvedPath === null) {
      return { ...citation, filePath: citation.filePath.replace(/^\/+/, ""), verified: false };
    }
    const file = filesByPath.get(resolvedPath);
    if (!file) {
      return { ...citation, verified: false };
    }

    const lineCount = file.lineCount;
    let startLine = citation.startLine;
    let endLine = citation.endLine;

    // Clamp into real bounds.
    if (startLine > lineCount) startLine = lineCount;
    if (endLine > lineCount) endLine = lineCount;
    if (startLine < 1) startLine = 1;
    if (endLine < startLine) endLine = startLine;

    const verified = startLine >= 1 && startLine <= lineCount && endLine >= startLine && endLine <= lineCount;

    return {
      ...citation,
      filePath: resolvedPath,
      startLine,
      endLine,
      verified,
    };
  });
}

/** Keep only citations that verified cleanly against the corpus. */
export function verifyAndFilterCitations(citations: Citation[], filesByPath: FileLookup): Citation[] {
  return verifyCitations(citations, filesByPath).filter((c) => c.verified === true);
}