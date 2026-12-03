import { useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Database,
  Download,
  FileCode2,
  FileText,
  FolderTree,
  GitBranch,
  GitPullRequest,
  KeyRound,
  Layers,
  Loader2,
  Play,
  Sparkles,
  Zap,
} from "lucide-react";
import {
  IngestRequestSchema,
  type HealthResponse,
  type IngestResponse,
  type PrAnalysis,
  type UsageMetrics,
} from "@repo-lens/shared";
import { BLAST_RADIUS_THEMES } from "../lib/layerPalette.js";

export const CONTEXT_WINDOW_TOKENS = 1_000_000;

export interface RepoPreset {
  label: string;
  url: string;
  kind: "repo" | "pr";
}

export const DEMO_REPO_PRESETS: readonly RepoPreset[] = [
  { label: "colinhacks/zod", url: "https://github.com/colinhacks/zod", kind: "repo" },
  { label: "honojs/hono", url: "https://github.com/honojs/hono", kind: "repo" },
  { label: "expressjs/express", url: "https://github.com/expressjs/express", kind: "repo" },
  { label: "hono #4998 (PR)", url: "https://github.com/honojs/hono/pull/4998", kind: "pr" },
];

export type HealthState =
  | { kind: "loading" }
  | { kind: "ok"; payload: HealthResponse }
  | { kind: "error"; message: string };

export type WorkspacePhase =
  | "idle"
  | "ingesting"
  | "analyzing"
  | "ready"
  | "error";

export interface RepoInputHeaderProps {
  health: HealthState;
  phase: WorkspacePhase;
  statusMessage: string | null;
  errorMessage: string | null;
  errorStatus?: number | null;
  ingestData: IngestResponse | null;
  hasArchitectureMap?: boolean;
  prAnalysis?: PrAnalysis | null;
  prAnalysisLoading?: boolean;
  usage: UsageMetrics | null;
  isMockMode: boolean;
  onIngestUrl: (url: string, subpath?: string) => void;
  onLoadMockWorkspace: () => void;
  onExportMermaid?: () => void;
  onExportGuide?: () => void;
}

function formatCompactNumber(value: number): string {
  return value.toLocaleString("en-US");
}

function getContextBarColor(ratio: number): string {
  if (ratio >= 0.85) return "bg-rose-400";
  if (ratio >= 0.6) return "bg-amber-400";
  return "bg-emerald-400";
}

interface SkippedGroup {
  directory: string;
  files: string[];
}

function groupSkippedFiles(rawFiles: readonly string[]): SkippedGroup[] {
  const byDir = new Map<string, string[]>();
  for (const raw of rawFiles) {
    const cleaned = raw.replace(/^budget:/, "");
    const parts = cleaned.split("/");
    const dir = parts.length > 1 ? parts.slice(0, Math.min(2, parts.length - 1)).join("/") : "(root)";
    const list = byDir.get(dir) ?? [];
    list.push(cleaned);
    byDir.set(dir, list);
  }
  return [...byDir.entries()]
    .map(([directory, files]) => ({ directory, files }))
    .sort((a, b) => b.files.length - a.files.length || a.directory.localeCompare(b.directory));
}

export function RepoInputHeader({
  health,
  phase,
  statusMessage,
  errorMessage,
  errorStatus = null,
  ingestData,
  hasArchitectureMap = false,
  prAnalysis = null,
  prAnalysisLoading = false,
  usage,
  isMockMode,
  onIngestUrl,
  onLoadMockWorkspace,
  onExportMermaid,
  onExportGuide,
}: RepoInputHeaderProps) {
  const [urlInput, setUrlInput] = useState("");
  const [subpathInput, setSubpathInput] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [showSkippedDetails, setShowSkippedDetails] = useState(false);

  const isBusy = phase === "ingesting" || phase === "analyzing";

  function submitUrl(raw: string, rawSubpath?: string) {
    const trimmed = raw.trim().replace(/\.git\/?$/, "");
    const trimmedSubpath = (rawSubpath ?? "").trim().replace(/^\/+|\/+$/g, "");
    const parsed = IngestRequestSchema.safeParse({
      url: trimmed,
      ...(trimmedSubpath ? { subpath: trimmedSubpath } : {}),
    });
    if (!parsed.success) {
      setValidationError(
        parsed.error.issues[0]?.message ??
          "Enter a public GitHub repo URL (https://github.com/owner/repo) or PR URL (/pull/123).",
      );
      return;
    }
    setValidationError(null);
    setShowSkippedDetails(false);
    if (parsed.data.subpath) {
      onIngestUrl(parsed.data.url, parsed.data.subpath);
    } else {
      onIngestUrl(parsed.data.url);
    }
  }

  function handleFormSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isBusy) return;
    submitUrl(urlInput, subpathInput);
  }

  function handlePresetClick(preset: RepoPreset) {
    if (isBusy) return;
    setUrlInput(preset.url);
    setSubpathInput("");
    setValidationError(null);
    submitUrl(preset.url);
  }

  const stats = ingestData?.stats;
  const estimatedTokens = stats?.estimatedTokens ?? 0;
  const tokenRatio = Math.min(1, estimatedTokens / CONTEXT_WINDOW_TOKENS);
  const tokenPercent = Math.min(100, tokenRatio * 100);

  const promptTokens = usage?.promptTokenCount ?? 0;
  const cachedTokens = usage?.cachedContentTokenCount ?? 0;
  const cacheHitRate =
    promptTokens > 0 ? Math.round((cachedTokens / promptTokens) * 100) : null;

  const skippedFiles = ingestData?.skippedFiles ?? [];
  const skippedGroups = useMemo(() => groupSkippedFiles(skippedFiles), [skippedFiles]);

  const isRateLimited =
    errorStatus === 429 ||
    (errorMessage !== null && /rate limit|GITHUB_TOKEN/i.test(errorMessage));
  const isNotFoundError = errorStatus === 404;

  return (
    <header className="shrink-0 border-b border-zinc-800/90 bg-zinc-950/95 backdrop-blur-md">
      {/* Row 1: Brand, URL + Subfolder Input, Exports & API Status */}
      <div className="flex flex-wrap items-center gap-2.5 px-4 py-2.5 lg:px-5">
        <div className="flex items-center gap-2.5 pr-1">
          <div className="flex h-7 w-7 items-center justify-center rounded-md border border-zinc-700/80 bg-zinc-900 shadow-inner">
            <Layers className="h-3.5 w-3.5 text-sky-400" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-sm font-semibold tracking-tight text-zinc-100">
              RepoLens
            </span>
            <span className="hidden text-[11px] font-medium text-zinc-500 xl:inline">
              Architecture Workspace
            </span>
          </div>
        </div>

        <form
          onSubmit={handleFormSubmit}
          className="flex min-w-[260px] flex-1 flex-wrap items-center gap-2 sm:flex-nowrap"
          noValidate
        >
          <div className="min-w-[220px] flex-1">
            <input
              type="url"
              value={urlInput}
              onChange={(e) => {
                setUrlInput(e.target.value);
                if (validationError) setValidationError(null);
              }}
              placeholder="https://github.com/owner/repo or https://github.com/owner/repo/pull/123"
              aria-label="GitHub repository or pull request URL"
              disabled={isBusy}
              className="h-8 w-full rounded-md border border-zinc-800 bg-zinc-900/90 px-3 font-mono text-xs text-zinc-100 placeholder-zinc-500 outline-none transition focus:border-sky-500/70 focus:ring-1 focus:ring-sky-500/40 disabled:opacity-60"
            />
          </div>

          <div className="relative w-full sm:w-44 lg:w-48">
            <FolderTree className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500" />
            <input
              type="text"
              value={subpathInput}
              onChange={(e) => setSubpathInput(e.target.value)}
              placeholder="Subfolder (e.g. packages/core)"
              aria-label="Optional subfolder path"
              disabled={isBusy}
              className="h-8 w-full rounded-md border border-zinc-800 bg-zinc-900/90 pl-8 pr-2.5 font-mono text-[11px] text-zinc-200 placeholder-zinc-500 outline-none transition focus:border-sky-500/70 focus:ring-1 focus:ring-sky-500/40 disabled:opacity-60"
            />
          </div>

          <button
            type="submit"
            disabled={isBusy}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-zinc-100 px-3 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isBusy ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{phase === "ingesting" ? "Ingesting" : "Mapping"}</span>
              </>
            ) : (
              <>
                <Play className="h-3 w-3 fill-current" />
                <span>Analyze</span>
              </>
            )}
          </button>
        </form>

        {/* Export Toolbar + Health Status Badge */}
        <div className="flex flex-wrap items-center gap-2">
          {hasArchitectureMap && onExportMermaid && onExportGuide && (
            <div className="flex items-center gap-1.5 border-r border-zinc-800 pr-2">
              <button
                type="button"
                onClick={onExportMermaid}
                aria-label="Export Mermaid diagram"
                className="inline-flex h-7 items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 text-[11px] font-medium text-zinc-200 transition hover:border-sky-500/50 hover:text-sky-200"
              >
                <Download className="h-3 w-3 text-sky-400" />
                <span>Export .mmd</span>
              </button>
              <button
                type="button"
                onClick={onExportGuide}
                aria-label="Export Onboarding Guide"
                className="inline-flex h-7 items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-2 text-[11px] font-medium text-zinc-200 transition hover:border-emerald-500/50 hover:text-emerald-200"
              >
                <FileText className="h-3 w-3 text-emerald-400" />
                <span>Export .md</span>
              </button>
            </div>
          )}

          {isMockMode && (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 font-mono text-[11px] font-medium text-amber-300">
              Mock Preview
            </span>
          )}
          {health.kind === "loading" && (
            <span className="rounded-full border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-400">
              Checking API...
            </span>
          )}
          {health.kind === "ok" && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              API online (v{health.payload.version})
            </span>
          )}
          {health.kind === "error" && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300">
              <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
              API offline
            </span>
          )}
        </div>
      </div>

      {/* Row 2: Demo presets + Live Ingestion Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-zinc-900 bg-zinc-950/70 px-4 py-1.5 text-xs lg:px-5">
        {/* Presets */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            Presets
          </span>
          {DEMO_REPO_PRESETS.map((preset) => (
            <button
              key={preset.url}
              type="button"
              disabled={isBusy}
              onClick={() => handlePresetClick(preset)}
              className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900/70 px-2 py-0.5 font-mono text-[11px] text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800/80 hover:text-white disabled:opacity-50"
            >
              {preset.kind === "pr" ? (
                <GitPullRequest className="h-3 w-3 text-violet-400" />
              ) : (
                <GitBranch className="h-3 w-3 text-zinc-400" />
              )}
              <span>{preset.label}</span>
            </button>
          ))}
          <button
            type="button"
            disabled={isBusy}
            onClick={onLoadMockWorkspace}
            className="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-300 transition hover:border-sky-400/50 hover:bg-sky-500/20 disabled:opacity-50"
          >
            <Sparkles className="h-3 w-3" />
            <span>Load Sample Map</span>
          </button>
        </div>

        {/* Live Ingestion Metrics & 1M Context Bar */}
        <div
          className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-zinc-300"
          aria-label="Live ingestion telemetry"
        >
          {ingestData ? (
            <>
              <span className="inline-flex items-center gap-1.5 text-zinc-200">
                {ingestData.pr ? (
                  <GitPullRequest className="h-3.5 w-3.5 text-violet-400" />
                ) : (
                  <GitBranch className="h-3.5 w-3.5 text-zinc-400" />
                )}
                <span className="font-semibold">
                  {ingestData.repo.owner}/{ingestData.repo.repo}
                </span>
                {ingestData.pr ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] text-violet-300">
                      PR #{ingestData.pr.prNumber}
                    </span>
                    {prAnalysis ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                          BLAST_RADIUS_THEMES[prAnalysis.blastRadius].badgeClass
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            BLAST_RADIUS_THEMES[prAnalysis.blastRadius].dotClass
                          }`}
                        />
                        {BLAST_RADIUS_THEMES[prAnalysis.blastRadius].label}
                      </span>
                    ) : prAnalysisLoading ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/10 px-2 py-0.5 text-[10px] text-violet-200">
                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        Analyzing PR...
                      </span>
                    ) : null}
                  </span>
                ) : (
                  <span className="text-zinc-500">
                    @{ingestData.repo.defaultBranch}
                  </span>
                )}
              </span>

              <span className="h-3 w-px bg-zinc-800" aria-hidden="true" />

              <span className="inline-flex items-center gap-1.5 text-zinc-300">
                <FileCode2 className="h-3.5 w-3.5 text-zinc-500" />
                <span>{formatCompactNumber(stats?.fileCount ?? 0)} files</span>
                {stats && stats.skippedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowSkippedDetails((prev) => !prev)}
                    aria-expanded={showSkippedDetails}
                    className="inline-flex items-center gap-0.5 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.2 text-[10px] text-amber-300 transition hover:bg-amber-500/20"
                  >
                    <span>{stats.skippedCount} skipped</span>
                    {showSkippedDetails ? (
                      <ChevronUp className="h-3 w-3" />
                    ) : (
                      <ChevronDown className="h-3 w-3" />
                    )}
                  </button>
                )}
              </span>

              <span className="inline-flex items-center gap-1 text-zinc-300">
                <Database className="h-3.5 w-3.5 text-zinc-500" />
                <span>{formatCompactNumber(stats?.totalLines ?? 0)} lines</span>
              </span>

              {/* 1M Context Window Bar */}
              <div
                className="flex items-center gap-2"
                title={`${formatCompactNumber(estimatedTokens)} estimated tokens out of ${formatCompactNumber(CONTEXT_WINDOW_TOKENS)} context window`}
              >
                <span className="text-zinc-400">
                  {formatCompactNumber(estimatedTokens)} / 1M tok
                </span>
                <div
                  role="progressbar"
                  aria-label="Estimated tokens vs 1M context window"
                  aria-valuemin={0}
                  aria-valuemax={CONTEXT_WINDOW_TOKENS}
                  aria-valuenow={estimatedTokens}
                  className="h-1.5 w-24 overflow-hidden rounded-full bg-zinc-800"
                >
                  <div
                    className={`h-full transition-all duration-300 ${getContextBarColor(tokenRatio)}`}
                    style={{ width: `${Math.max(estimatedTokens > 0 ? 3 : 0, tokenPercent)}%` }}
                  />
                </div>
                <span className="text-zinc-500">{tokenPercent.toFixed(1)}%</span>
              </div>

              {/* Gemini Cache Hit Rate Badge */}
              <span
                title={
                  promptTokens > 0
                    ? `${formatCompactNumber(cachedTokens)} cached / ${formatCompactNumber(promptTokens)} prompt tokens`
                    : "Awaiting Gemini response metrics"
                }
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                  cacheHitRate === null
                    ? "border-zinc-800 bg-zinc-900 text-zinc-400"
                    : cacheHitRate > 0
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                }`}
              >
                <Zap className="h-3 w-3" />
                <span>
                  {cacheHitRate === null
                    ? "Gemini cache: —"
                    : `Gemini cache: ${cacheHitRate}% hit`}
                </span>
              </span>
            </>
          ) : (
            <span className="text-zinc-500">
              {statusMessage ??
                "Paste a public GitHub repo/PR URL or load a preset to begin"}
            </span>
          )}
        </div>
      </div>

      {/* Collapsible Pruned Directories / Skipped Files Breakdown */}
      {showSkippedDetails && stats && stats.skippedCount > 0 && (
        <div
          aria-label="Pruned directories and skipped files"
          className="border-t border-amber-500/25 bg-zinc-950 px-4 py-3 text-xs lg:px-5"
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-200">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              <span className="font-medium">
                Pruned Directories &amp; Skipped Files ({stats.skippedCount})
              </span>
              <span className="text-[11px] text-zinc-400">
                Use the Subfolder input above to scope ingestion to a specific directory.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowSkippedDetails(false)}
              className="rounded border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-zinc-800"
            >
              Hide
            </button>
          </div>

          {skippedGroups.length > 0 ? (
            <div className="grid max-h-40 gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
              {skippedGroups.map((group) => (
                <div
                  key={group.directory}
                  className="rounded border border-zinc-800 bg-zinc-900/60 p-2 font-mono text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2 text-zinc-200">
                    <span className="truncate font-semibold">{group.directory}</span>
                    <span className="shrink-0 text-amber-300">
                      {group.files.length}
                    </span>
                  </div>
                  <div className="mt-1 truncate text-[10px] text-zinc-500">
                    {group.files.slice(0, 3).join(", ")}
                    {group.files.length > 3 ? ` +${group.files.length - 3} more` : ""}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-zinc-400">
              {stats.skippedCount} files exceeded the corpus token cap.
            </p>
          )}
        </div>
      )}

      {/* Validation / Status / Actionable Error Banner */}
      {(validationError || errorMessage || (isBusy && statusMessage)) && (
        <div
          role={validationError || errorMessage ? "alert" : "status"}
          className={`flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2 text-xs lg:px-5 ${
            validationError || errorMessage
              ? "border-rose-500/30 bg-rose-950/40 text-rose-200"
              : "border-sky-500/20 bg-sky-950/30 text-sky-200"
          }`}
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            {isRateLimited && (
              <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
            )}
            <div className="min-w-0">
              <div className="truncate font-medium">
                {validationError ?? errorMessage ?? statusMessage}
              </div>
              {isRateLimited && (
                <p className="mt-0.5 text-[11px] text-amber-200/90">
                  Add <code className="rounded bg-black/40 px-1 py-0.2 font-mono">GITHUB_TOKEN=ghp_...</code> to your root <code className="rounded bg-black/40 px-1 py-0.2 font-mono">.env</code> file and restart the API server to raise GitHub&apos;s limit from 60 to 5,000 req/hr.
                </p>
              )}
              {isNotFoundError && !isRateLimited && (
                <p className="mt-0.5 text-[11px] text-rose-200/90">
                  Private repositories are not supported — verify the repository or PR URL exists and is publicly accessible.
                </p>
              )}
            </div>
          </div>

          {!isBusy && errorMessage && (
            <button
              type="button"
              onClick={onLoadMockWorkspace}
              className="shrink-0 rounded border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-zinc-800"
            >
              Preview Sample Map instead
            </button>
          )}
        </div>
      )}
    </header>
  );
}
