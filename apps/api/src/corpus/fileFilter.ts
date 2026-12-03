import ignore from "ignore";

/** Directories whose entire contents are noise. */
export const NOISE_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  "vendor",
  "__pycache__",
]);

/** Lockfile base names to skip. */
export const LOCKFILES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "poetry.lock",
]);

/** Extensions that indicate binary assets. */
export const BINARY_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "bmp", "pdf",
  "zip", "gz", "tar", "7z", "rar",
  "woff", "woff2", "ttf", "otf", "eot",
  "mp3", "mp4", "webm", "mov", "avi",
  "exe", "dll", "so", "dylib", "bin", "class", "jar", "wasm",
  "psd", "sketch",
]);

export const DEFAULT_MAX_FILE_BYTES = 200 * 1024;

export interface FilterCandidate {
  /** Repo-relative path, posix separators. */
  path: string;
  sizeBytes: number;
  isDirectory: boolean;
}

export interface FilterRules {
  maxFileBytes: number;
  gitignorePatterns: string[];
}

export function defaultFilterRules(gitignorePatterns: string[] = []): FilterRules {
  return { maxFileBytes: DEFAULT_MAX_FILE_BYTES, gitignorePatterns };
}

/** Build a matcher from .gitignore pattern lines using the `ignore` package. */
export function buildGitignoreMatcher(patterns: string[]): (path: string) => boolean {
  const ig = ignore();
  for (const pattern of patterns) {
    if (pattern && !pattern.trim().startsWith("#")) {
      ig.add(pattern);
    }
  }
  return (path: string): boolean => {
    try {
      return ig.ignores(path);
    } catch {
      return false;
    }
  };
}

function hasNoiseSegment(path: string): boolean {
  return path
    .split("/")
    .some((segment) => NOISE_DIRS.has(segment));
}

function isMinified(path: string): boolean {
  const segments = path.split("/");
  const base = segments[segments.length - 1] ?? "";
  return /\.min\./.test(base);
}

function hasBinaryExtension(path: string): boolean {
  const base = (path.split("/").pop() ?? "");
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return false; // no extension (or dotfile)
  const ext = base.slice(dot + 1).toLowerCase();
  return BINARY_EXTENSIONS.has(ext);
}

/**
 * The include decision is the conjunction of every noise rule:
 * not a noise directory, not a lockfile, not minified, not a binary asset,
 * within the size cap, and not matched by the repo's .gitignore.
 * Size exactly equal to maxFileBytes is included; one byte over is excluded.
 */
export function shouldIncludeFile(candidate: FilterCandidate, rules: FilterRules): boolean {
  if (candidate.isDirectory) return false;
  if (hasNoiseSegment(candidate.path)) return false;

  const base = candidate.path.split("/").pop() ?? "";
  if (LOCKFILES.has(base)) return false;
  if (isMinified(candidate.path)) return false;
  if (hasBinaryExtension(candidate.path)) return false;
  if (candidate.sizeBytes > rules.maxFileBytes) return false;

  if (rules.gitignorePatterns.length > 0) {
    const matcher = buildGitignoreMatcher(rules.gitignorePatterns);
    if (matcher(candidate.path)) return false;
  }

  return true;
}