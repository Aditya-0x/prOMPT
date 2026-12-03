import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  FileCode2,
  FileDiff,
  Loader2,
  Maximize2,
  Minimize2,
  ShieldCheck,
  X,
} from "lucide-react";
import type { FileContentResponse, RepoMetadata } from "@repo-lens/shared";
import {
  highlightCodeLines,
  toPlainTextLines,
  type HighlightedToken,
} from "../lib/highlighter.js";

export interface CodeCitationTarget {
  filePath: string;
  startLine?: number;
  endLine?: number;
  symbol?: string;
  reason?: string;
  verified?: boolean;
  initialMode?: "file" | "diff";
}

export interface CodeCitationDrawerProps {
  target: CodeCitationTarget | null;
  repo: RepoMetadata | null;
  gitRef?: string;
  loading: boolean;
  error: string | null;
  fileData: FileContentResponse | null;
  isPrChangedFile?: boolean;
  prDiff?: string | null;
  prDiffLoading?: boolean;
  prDiffError?: string | null;
  onRequestPrDiff?: (filePath: string) => void;
  onClose: () => void;
}

const DEFAULT_WIDTH = 580;
const MIN_WIDTH = 420;

export function formatPathWithLines(target: CodeCitationTarget): string {
  if (target.startLine === undefined) return target.filePath;
  const end = target.endLine ?? target.startLine;
  return end > target.startLine
    ? `${target.filePath}:${target.startLine}-${end}`
    : `${target.filePath}:${target.startLine}`;
}

export function buildGitHubBlobUrl(
  repo: RepoMetadata,
  gitRef: string | undefined,
  target: CodeCitationTarget,
): string {
  const ref = encodeURIComponent(gitRef || repo.headSha || repo.defaultBranch);
  const encodedPath = target.filePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const base = `https://github.com/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/blob/${ref}/${encodedPath}`;
  if (target.startLine === undefined) return base;
  const end = target.endLine ?? target.startLine;
  return end > target.startLine
    ? `${base}#L${target.startLine}-L${end}`
    : `${base}#L${target.startLine}`;
}

interface ParsedDiffLine {
  kind: "meta" | "hunk" | "add" | "del" | "context";
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

const HUNK_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

function parseUnifiedDiff(rawDiff: string): ParsedDiffLine[] {
  const out: ParsedDiffLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  for (const line of rawDiff.split("\n")) {
    const hunkMatch = HUNK_RE.exec(line);
    if (hunkMatch) {
      oldLine = Number(hunkMatch[1]);
      newLine = Number(hunkMatch[2]);
      inHunk = true;
      out.push({ kind: "hunk", oldLine: null, newLine: null, text: line });
      continue;
    }

    if (
      !inHunk ||
      line.startsWith("diff --git") ||
      line.startsWith("index ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ")
    ) {
      out.push({ kind: "meta", oldLine: null, newLine: null, text: line });
      continue;
    }

    if (line.startsWith("+")) {
      out.push({ kind: "add", oldLine: null, newLine: newLine++, text: line });
    } else if (line.startsWith("-")) {
      out.push({ kind: "del", oldLine: oldLine++, newLine: null, text: line });
    } else if (line.startsWith("\\")) {
      out.push({ kind: "meta", oldLine: null, newLine: null, text: line });
    } else {
      out.push({ kind: "context", oldLine: oldLine++, newLine: newLine++, text: line });
    }
  }

  return out;
}

export function CodeCitationDrawer({
  target,
  repo,
  gitRef,
  loading,
  error,
  fileData,
  isPrChangedFile = false,
  prDiff = null,
  prDiffLoading = false,
  prDiffError = null,
  onRequestPrDiff,
  onClose,
}: CodeCitationDrawerProps) {
  const [tokenLines, setTokenLines] = useState<HighlightedToken[][]>([]);
  const [copiedPath, setCopiedPath] = useState(false);
  const [drawerWidth, setDrawerWidth] = useState(DEFAULT_WIDTH);
  const [isExpanded, setIsExpanded] = useState(false);
  const [viewMode, setViewMode] = useState<"file" | "diff">("file");
  const firstCitedRef = useRef<HTMLTableRowElement | null>(null);
  const draggingRef = useRef(false);
  const onRequestPrDiffRef = useRef(onRequestPrDiff);
  onRequestPrDiffRef.current = onRequestPrDiff;

  useEffect(() => {
    if (!target) return;
    const nextMode =
      target.initialMode === "diff" && isPrChangedFile ? "diff" : "file";
    setViewMode(nextMode);
    if (nextMode === "diff") {
      onRequestPrDiffRef.current?.(target.filePath);
    }
  }, [target, isPrChangedFile]);

  useEffect(() => {
    if (!target || !fileData) {
      setTokenLines([]);
      return;
    }

    let cancelled = false;
    setTokenLines(toPlainTextLines(fileData.content));

    void highlightCodeLines(fileData.content, target.filePath).then((lines) => {
      if (!cancelled) {
        setTokenLines(lines);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [target, fileData]);

  useEffect(() => {
    if (viewMode !== "file" || !target?.startLine || tokenLines.length === 0) return;
    const el = firstCitedRef.current;
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [viewMode, target?.filePath, target?.startLine, target?.endLine, tokenLines.length]);

  useEffect(() => {
    function onMouseMove(e: MouseEvent) {
      if (!draggingRef.current) return;
      const maxAllowed = Math.max(MIN_WIDTH, window.innerWidth - 120);
      const next = Math.min(maxAllowed, Math.max(MIN_WIDTH, window.innerWidth - e.clientX));
      setDrawerWidth(next);
    }
    function onMouseUp() {
      draggingRef.current = false;
    }
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, []);

  const parsedDiffLines = useMemo(
    () => (prDiff ? parseUnifiedDiff(prDiff) : []),
    [prDiff],
  );

  if (!target) return null;

  const startLine = target.startLine;
  const endLine = target.endLine ?? target.startLine;
  const pathWithLines = formatPathWithLines(target);
  const githubUrl = repo ? buildGitHubBlobUrl(repo, gitRef, target) : null;

  async function handleCopyPath() {
    try {
      await navigator.clipboard.writeText(pathWithLines);
      setCopiedPath(true);
      window.setTimeout(() => setCopiedPath(false), 1600);
    } catch {
      // Clipboard unavailable in restricted context.
    }
  }

  function startResize(e: ReactMouseEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsExpanded(false);
    draggingRef.current = true;
  }

  function handleSelectMode(nextMode: "file" | "diff") {
    setViewMode(nextMode);
    if (nextMode === "diff" && target) {
      onRequestPrDiff?.(target.filePath);
    }
  }

  return (
    <div
      className="pointer-events-none fixed inset-0 z-40 flex justify-end"
      aria-live="polite"
    >
      {/* Subtle click-away backdrop */}
      <div
        className="pointer-events-auto flex-1 bg-black/45 backdrop-blur-[1px] transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Code citation drawer for ${target.filePath}`}
        style={{ width: isExpanded ? "min(86vw, 1080px)" : `min(94vw, ${drawerWidth}px)` }}
        className="pointer-events-auto relative flex h-full flex-col border-l border-zinc-800 bg-[#0b0b0e] shadow-[-18px_0_48px_rgba(0,0,0,0.65)]"
      >
        {/* Left resize handle */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize code citation drawer"
          onMouseDown={startResize}
          title="Drag to resize"
          className="absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize transition hover:bg-sky-500/50"
        />

        {/* Top Header */}
        <div className="flex items-center justify-between gap-2 border-b border-zinc-800/90 bg-zinc-950 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            {viewMode === "diff" ? (
              <FileDiff className="h-4 w-4 shrink-0 text-violet-400" />
            ) : (
              <FileCode2 className="h-4 w-4 shrink-0 text-sky-400" />
            )}
            <span className="truncate font-mono text-xs font-medium text-zinc-100">
              {target.filePath}
            </span>
            {startLine !== undefined ? (
              <span className="shrink-0 rounded border border-sky-500/35 bg-sky-500/15 px-1.5 py-0.5 font-mono text-[11px] text-sky-300">
                L{startLine}
                {endLine && endLine !== startLine ? `–L${endLine}` : ""}
              </span>
            ) : (
              <span className="shrink-0 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                Full file
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopyPath()}
              className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-1 font-mono text-[11px] text-zinc-300 transition hover:border-zinc-700 hover:text-white"
            >
              {copiedPath ? (
                <>
                  <Check className="h-3 w-3 text-emerald-400" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>Copy path:lines</span>
                </>
              )}
            </button>

            {githubUrl && (
              <a
                href={githubUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] font-medium text-zinc-200 transition hover:border-sky-500/50 hover:text-sky-200"
              >
                <ExternalLink className="h-3 w-3" />
                <span>Open on GitHub</span>
              </a>
            )}

            <button
              type="button"
              onClick={() => setIsExpanded((prev) => !prev)}
              aria-label={isExpanded ? "Restore drawer width" : "Expand drawer width"}
              className="hidden rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100 sm:inline-flex"
            >
              {isExpanded ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close code drawer"
              className="rounded p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Compact Citation Metadata Banner & Full File / PR Diff Toggle */}
        {(isPrChangedFile ||
          target.symbol ||
          target.reason ||
          target.verified !== undefined ||
          fileData) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 bg-zinc-950/75 px-4 py-2 text-xs">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              {target.verified === true && (
                <span className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                  <ShieldCheck className="h-3 w-3" />
                  Verified
                </span>
              )}
              {target.verified === false && (
                <span className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                  <AlertTriangle className="h-3 w-3" />
                  Unverified
                </span>
              )}
              {target.symbol && (
                <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-[11px] text-sky-200">
                  {target.symbol}
                </span>
              )}
              {target.reason && (
                <span className="text-[11px] leading-snug text-zinc-300">
                  {target.reason}
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {isPrChangedFile && (
                <div
                  role="group"
                  aria-label="Code view mode"
                  className="inline-flex rounded-md border border-zinc-800 bg-zinc-900 p-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={viewMode === "file"}
                    onClick={() => handleSelectMode("file")}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                      viewMode === "file"
                        ? "bg-zinc-800 text-zinc-100 shadow-sm"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    Full File
                  </button>
                  <button
                    type="button"
                    aria-pressed={viewMode === "diff"}
                    onClick={() => handleSelectMode("diff")}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                      viewMode === "diff"
                        ? "bg-violet-500/25 text-violet-200 shadow-sm"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    PR Diff
                  </button>
                </div>
              )}

              {viewMode === "file" && fileData && (
                <span className="font-mono text-[10px] text-zinc-500">
                  {fileData.lineCount} lines
                </span>
              )}
            </div>
          </div>
        )}

        {/* Code / Diff Surface */}
        <div className="min-h-0 flex-1 overflow-auto bg-[#09090c] font-mono text-xs leading-5">
          {viewMode === "diff" ? (
            prDiffLoading ? (
              <div className="flex h-64 items-center justify-center gap-2 text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Loading PR diff...</span>
              </div>
            ) : prDiffError ? (
              <div
                role="alert"
                className="m-4 rounded-lg border border-rose-500/30 bg-rose-950/30 p-3 text-xs text-rose-200"
              >
                {prDiffError}
              </div>
            ) : parsedDiffLines.length > 0 ? (
              <table className="w-full border-collapse" data-testid="pr-diff-table">
                <tbody>
                  {parsedDiffLines.map((line, idx) => {
                    const rowClass =
                      line.kind === "add"
                        ? "bg-emerald-500/15 text-emerald-200"
                        : line.kind === "del"
                          ? "bg-rose-500/15 text-rose-200"
                          : line.kind === "hunk"
                            ? "bg-sky-500/10 text-sky-300"
                            : line.kind === "meta"
                              ? "text-zinc-500"
                              : "text-zinc-300";

                    return (
                      <tr
                        key={idx}
                        data-diff-kind={line.kind}
                        className={rowClass}
                      >
                        <td className="w-11 select-none border-r border-zinc-800/80 px-2 py-0.5 text-right text-[10px] text-zinc-600">
                          {line.oldLine ?? ""}
                        </td>
                        <td className="w-11 select-none border-r border-zinc-800/80 px-2 py-0.5 text-right text-[10px] text-zinc-600">
                          {line.newLine ?? ""}
                        </td>
                        <td className="whitespace-pre px-3 py-0.5">{line.text}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <div className="p-6 text-xs text-zinc-500">
                No unified diff lines available for this file.
              </div>
            )
          ) : loading ? (
            <div className="flex h-64 items-center justify-center gap-2 text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading file contents...</span>
            </div>
          ) : error ? (
            <div
              role="alert"
              className="m-4 rounded-lg border border-rose-500/30 bg-rose-950/30 p-3 text-xs text-rose-200"
            >
              {error}
            </div>
          ) : fileData ? (
            <table className="w-full border-collapse">
              <tbody>
                {tokenLines.map((tokens, idx) => {
                  const lineNum = idx + 1;
                  const isCited =
                    startLine !== undefined &&
                    endLine !== undefined &&
                    lineNum >= startLine &&
                    lineNum <= endLine;
                  const isFirstCited = startLine !== undefined && lineNum === startLine;

                  return (
                    <tr
                      key={lineNum}
                      ref={isFirstCited ? firstCitedRef : undefined}
                      data-line={lineNum}
                      data-highlighted={isCited ? "true" : "false"}
                      className={isCited ? "bg-sky-500/15" : "hover:bg-zinc-900/50"}
                    >
                      <td
                        className={`w-14 select-none border-r px-3 py-0.5 text-right text-[11px] ${
                          isCited
                            ? "border-sky-400 font-semibold text-sky-300"
                            : "border-zinc-800/80 text-zinc-600"
                        }`}
                      >
                        {lineNum}
                      </td>
                      <td className="whitespace-pre px-4 py-0.5">
                        {tokens.map((tok, tokIdx) => (
                          <span
                            key={tokIdx}
                            style={tok.color ? { color: tok.color } : undefined}
                          >
                            {tok.content}
                          </span>
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : null}
        </div>
      </aside>
    </div>
  );
}
