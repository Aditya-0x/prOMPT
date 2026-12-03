import { createHighlighterCore, type HighlighterCore, type ThemedToken } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import { bundledLanguages, type BundledLanguage } from "shiki/langs";
import { bundledThemes } from "shiki/themes";

export interface HighlightedToken {
  content: string;
  color?: string;
}

const THEME_NAME = "github-dark-default";

const EXTENSION_TO_LANG: Record<string, BundledLanguage> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  json: "json",
  jsonc: "jsonc",
  py: "python",
  go: "go",
  rs: "rust",
  java: "java",
  rb: "ruby",
  php: "php",
  cs: "csharp",
  cpp: "cpp",
  cc: "cpp",
  c: "c",
  h: "c",
  css: "css",
  scss: "scss",
  html: "html",
  md: "markdown",
  mdx: "mdx",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  sql: "sql",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  vue: "vue",
  svelte: "svelte",
  graphql: "graphql",
  gql: "graphql",
};

export function inferShikiLanguage(filePath: string): BundledLanguage | null {
  const base = (filePath.split("/").pop() ?? "").toLowerCase();
  if (base === "dockerfile" || base.startsWith("dockerfile.")) return "docker";
  if (base === "makefile") return "makefile";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return null;
  const ext = base.slice(dot + 1);
  return EXTENSION_TO_LANG[ext] ?? null;
}

let highlighterPromise: Promise<HighlighterCore> | null = null;
const loadedLangs = new Set<string>();

function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighterCore({
      themes: [bundledThemes[THEME_NAME]],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    });
  }
  return highlighterPromise;
}

export function toPlainTextLines(code: string): HighlightedToken[][] {
  return code.split("\n").map((line) => [{ content: line, color: "#e4e4e7" }]);
}

/**
 * Tokenize source code into per-line syntax-highlighted tokens aligned 1:1
 * with corpus line numbers. Falls back safely to plaintext lines if the
 * language has no grammar or highlighting fails.
 */
export async function highlightCodeLines(
  code: string,
  filePath: string,
): Promise<HighlightedToken[][]> {
  const lang = inferShikiLanguage(filePath);
  if (!lang) {
    return toPlainTextLines(code);
  }

  try {
    const highlighter = await getHighlighter();
    if (!loadedLangs.has(lang)) {
      const loader = bundledLanguages[lang];
      if (!loader) return toPlainTextLines(code);
      await highlighter.loadLanguage(loader);
      loadedLangs.add(lang);
    }
    const tokenLines: ThemedToken[][] = highlighter.codeToTokensBase(code, {
      lang,
      theme: THEME_NAME,
    });
    return tokenLines.map((line) =>
      line.length === 0
        ? [{ content: "", color: "#e4e4e7" }]
        : line.map((t) => ({ content: t.content, color: t.color })),
    );
  } catch {
    return toPlainTextLines(code);
  }
}
