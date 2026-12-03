import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type {
  ArchitectureResponse,
  AskResponse,
  ConnectionsResponse,
  FileContentResponse,
  IngestResponse,
  PrAnalysisResponse,
} from "@repo-lens/shared";
import { App } from "./App.js";

function installDomPolyfills() {
  if (typeof globalThis.ResizeObserver === "undefined") {
    class MockResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", MockResizeObserver);
  }
  if (typeof globalThis.DOMMatrixReadOnly === "undefined") {
    class MockDOMMatrixReadOnly {
      m22 = 1;
      a = 1;
      b = 0;
      c = 0;
      d = 1;
      e = 0;
      f = 0;
    }
    vi.stubGlobal("DOMMatrixReadOnly", MockDOMMatrixReadOnly);
  }
}

function stubFetch(impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<unknown>) {
  vi.stubGlobal("fetch", vi.fn(impl));
}

function jsonResponse(body: unknown, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? "OK" : "Error",
    json: () => Promise.resolve(body),
  });
}

beforeEach(() => {
  installDomPolyfills();
});

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

describe("App health badge", () => {
  it("shows the API online badge when /api/health succeeds", async () => {
    stubFetch(() =>
      jsonResponse({
        status: "ok",
        version: "0.1.0",
        timestamp: new Date().toISOString(),
      }),
    );

    render(<App />);

    const badge = await screen.findByText(/API online/);
    expect(badge).toBeTruthy();
    expect(badge.textContent).toContain("v0.1.0");
    expect(screen.queryByText(/API offline/)).toBeNull();
    await waitFor(() => {
      expect(screen.queryByText(/Checking API/)).toBeNull();
    });
  });

  it("shows the API offline badge when fetch rejects (network failure)", async () => {
    stubFetch(() => Promise.reject(new Error("network")));

    render(<App />);

    const badge = await screen.findByText(/API offline/);
    expect(badge).toBeTruthy();
    expect(screen.queryByText(/API online/)).toBeNull();
  });

  it("shows the API offline badge when the response body is malformed", async () => {
    stubFetch(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.reject(new Error("bad json")),
      }),
    );

    render(<App />);

    const badge = await screen.findByText(/API offline/);
    expect(badge).toBeTruthy();
    expect(screen.queryByText(/API online/)).toBeNull();
  });

  it("shows the API offline badge when the payload fails schema validation", async () => {
    stubFetch(() =>
      jsonResponse({
        status: "not-ok",
        version: "0.1.0",
      }),
    );

    render(<App />);

    const badge = await screen.findByText(/API offline/);
    expect(badge).toBeTruthy();
    expect(screen.queryByText(/API online/)).toBeNull();
  });
});

describe("App Interactive Architecture Workspace", () => {
  it("loads mock sample architecture map and supports node, file, and edge deep-dive flows", async () => {
    stubFetch(() =>
      jsonResponse({
        status: "ok",
        version: "0.1.0",
        timestamp: new Date().toISOString(),
      }),
    );

    render(<App />);
    await screen.findByText(/API online/);

    fireEvent.click(screen.getByRole("button", { name: /Load Sample Map/i }));

    // Top telemetry updates with mock stats
    expect(await screen.findByText("acme/commerce-core")).toBeTruthy();
    expect(screen.getByText("8 files")).toBeTruthy();
    expect(screen.getByText("141 lines")).toBeTruthy();
    expect(screen.getByText("184,200 / 1M tok")).toBeTruthy();
    expect(screen.getByText("Gemini cache: 0% hit")).toBeTruthy();

    // Custom module nodes render with titles and summaries
    const uiNode = await screen.findByTestId("module-node-checkout-ui");
    expect(uiNode.textContent).toContain("Checkout UI");
    expect(uiNode.textContent).toContain("1 file");
    expect(screen.getByTestId("module-node-orders-api")).toBeTruthy();
    expect(screen.getByTestId("module-node-orders-db")).toBeTruthy();

    // Click a node -> opens right-hand Inspector Drawer
    fireEvent.click(uiNode);
    const inspector = await screen.findByRole("complementary", {
      name: /Module inspector for Checkout UI/i,
    });
    expect(inspector.textContent).toContain("CheckoutPanelProps");
    expect(inspector.textContent).toContain("apps/web/src/components/CheckoutPanel.tsx");

    // Click a file -> opens CodeCitationDrawer
    fireEvent.click(
      screen.getByRole("button", {
        name: /apps\/web\/src\/components\/CheckoutPanel\.tsx/i,
      }),
    );
    const codeDialog = await screen.findByRole("dialog", {
      name: /Code citation drawer for apps\/web\/src\/components\/CheckoutPanel\.tsx/i,
    });
    expect(codeDialog.textContent).toContain("export function CheckoutPanel");
    fireEvent.click(screen.getByRole("button", { name: /Close code drawer/i }));

    // Click Explain on connected module -> opens Connection Deep-Dive & updates cache hit rate
    const explainButtons = screen.getAllByRole("button", { name: /^Explain$/i });
    fireEvent.click(explainButtons[0]);

    const connInspector = await screen.findByRole("complementary", {
      name: /Connection deep-dive inspector/i,
    });
    expect(connInspector.textContent).toContain("CheckoutPanel dispatches a POST /api/orders");
    expect(screen.getByText("Gemini cache: 95% hit")).toBeTruthy();

    // Click file:line citation -> opens CodeCitationDrawer highlighted at cited line span
    const citationBtn = screen.getByRole("button", {
      name: /apps\/web\/src\/components\/CheckoutPanel\.tsx:14-19/i,
    });
    fireEvent.click(citationBtn);
    const citedDialog = await screen.findByRole("dialog", {
      name: /Code citation drawer for apps\/web\/src\/components\/CheckoutPanel\.tsx/i,
    });
    const highlightedRow = citedDialog.querySelector('tr[data-line="14"]');
    expect(highlightedRow?.getAttribute("data-highlighted")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Close code drawer/i }));

    // Switch to Ask & Implement tab, ask via starter chip, and jump back via Affected Module pill
    fireEvent.click(screen.getByRole("tab", { name: /Ask & Implement/i }));
    fireEvent.click(
      screen.getByRole("button", { name: /Where do I add a new API endpoint\?/i }),
    );
    expect(await screen.findByText(/Add new endpoint contracts in Shared Contracts/i)).toBeTruthy();

    // Click citation inside Implementation Q&A -> opens CodeCitationDrawer
    fireEvent.click(
      screen.getByRole("button", {
        name: /packages\/shared\/src\/contracts\.ts:3-15/i,
      }),
    );
    const qaCodeDialog = await screen.findByRole("dialog", {
      name: /Code citation drawer for packages\/shared\/src\/contracts\.ts/i,
    });
    expect(qaCodeDialog.querySelector('tr[data-line="3"]')?.getAttribute("data-highlighted")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Close code drawer/i }));

    // Click Affected Module pill -> switches to Architecture Map & focuses matching node
    fireEvent.click(screen.getByRole("button", { name: /Shared Contracts/i }));
    const focusedNode = await screen.findByTestId("module-node-shared-contracts");
    expect(focusedNode.getAttribute("data-focused")).toBe("true");

    // PR Review placeholder tab renders empty state with sample PR button when not in PR mode
    fireEvent.click(screen.getByRole("tab", { name: /PR Review/i }));
    expect(await screen.findByText(/PR Review & Blast Radius Mode/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Preview Sample PR/i })).toBeTruthy();
  });

  it("ingests a live PR URL and handles architecture, connection, and file API responses", async () => {
    const ingestPayload: IngestResponse = {
      sessionId: "live-session-42",
      repo: {
        owner: "honojs",
        repo: "hono",
        defaultBranch: "main",
        description: "Web framework",
        language: "TypeScript",
        stars: 20000,
        forks: 600,
        pushedAt: "2026-12-01T00:00:00Z",
        headSha: "deadbeef1234",
      },
      pr: {
        prNumber: 3900,
        title: "feat: cache middleware",
        headSha: "deadbeef1234",
        baseSha: "cafebabe5678",
        changedFiles: ["src/router.ts"],
        diffs: {},
      },
      stats: {
        fileCount: 42,
        totalLines: 3150,
        estimatedTokens: 250_000,
        skippedCount: 1,
      },
      fileTree: ["src/router.ts", "src/context.ts"],
    };

    const archPayload: ArchitectureResponse = {
      architectureMap: {
        repoSummary: "Lightweight ultrafast web router and context runtime.",
        techStack: ["TypeScript", "Web Standards"],
        entryPoints: [
          {
            filePath: "src/router.ts",
            startLine: 1,
            endLine: 4,
            symbol: "createRouter",
            reason: "Main router export.",
            verified: true,
          },
        ],
        nodes: [
          {
            id: "router-core",
            label: "Router Core",
            layer: "backend",
            summary: "Matches HTTP paths and dispatches middleware handlers.",
            files: ["src/router.ts"],
            keyExports: ["createRouter"],
          },
          {
            id: "request-context",
            label: "Request Context",
            layer: "shared",
            summary: "Wraps Fetch Request and Response objects for handlers.",
            files: ["src/context.ts"],
            keyExports: ["Context"],
          },
        ],
        edges: [
          {
            id: "edge-router-ctx",
            source: "router-core",
            target: "request-context",
            relationship: "HTTP API",
            dataFlow: "Constructs Context per incoming Request.",
            evidence: [
              {
                filePath: "src/router.ts",
                startLine: 2,
                endLine: 4,
                symbol: "dispatch",
                reason: "Creates Context before invoking middleware.",
                verified: true,
              },
            ],
          },
        ],
      },
      usage: {
        promptTokenCount: 250_000,
        cachedContentTokenCount: 0,
        candidatesTokenCount: 950,
      },
    };

    const connPayload: ConnectionsResponse = {
      connection: {
        sourceNodeId: "router-core",
        targetNodeId: "request-context",
        explanation: "Router Core instantiates Request Context and passes it down the middleware chain.",
        directImports: ['import { Context } from "./context.js";'],
        steps: [
          {
            description: "Router Core initializes Context with the incoming Fetch Request.",
            citations: [
              {
                filePath: "src/router.ts",
                startLine: 2,
                endLine: 3,
                symbol: "dispatch",
                reason: "Instantiates new Context(req).",
                verified: true,
              },
            ],
          },
        ],
      },
      usage: {
        promptTokenCount: 250_400,
        cachedContentTokenCount: 235_376,
        candidatesTokenCount: 410,
      },
    };

    const filePayload: FileContentResponse = {
      content: 'import { Context } from "./context.js";\nexport function dispatch(req: Request) {\n  return new Context(req);\n}',
      lineCount: 4,
    };

    const askPayloadFirst: AskResponse = {
      answer: {
        directAnswer: "Register new routes on the router core and construct a Context instance.",
        affectedModules: ["Router Core", "Request Context"],
        implementationSteps: [
          {
            stepNumber: 1,
            title: "Add dispatch branch",
            description: "Extend dispatch(req) to construct Context for the new route.",
            targetCitations: [
              {
                filePath: "src/router.ts",
                startLine: 2,
                endLine: 3,
                symbol: "dispatch",
                reason: "Creates Context for matched route.",
                verified: true,
              },
            ],
          },
        ],
        edgeCases: ["Ensure unmatched routes return 404."],
      },
      usage: {
        promptTokenCount: 250_700,
        cachedContentTokenCount: 240_672,
        candidatesTokenCount: 380,
      },
    };

    const askBodies: Array<{ query?: string; history?: unknown[] }> = [];

    const prAnalysisPayload: PrAnalysisResponse = {
      analysis: {
        prNumber: 3900,
        title: "feat: cache middleware",
        summary: "Adds cache headers on router dispatch.",
        changedFiles: ["src/router.ts"],
        affectedNodeIds: ["router-core"],
        blastRadius: "high",
        architecturalImpact: "Touches core HTTP dispatch path before Request Context construction.",
        walkthroughSteps: [
          {
            title: "Inspect cache check in dispatch",
            explanation: "Verify cache key generation before forwarding to middleware.",
            citation: {
              filePath: "src/router.ts",
              startLine: 2,
              endLine: 3,
              symbol: "dispatch",
              reason: "Creates Context during request dispatch.",
              verified: true,
            },
          },
        ],
      },
      usage: {
        promptTokenCount: 250_900,
        cachedContentTokenCount: 241_000,
        candidatesTokenCount: 310,
      },
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/health")) {
        return jsonResponse({
          status: "ok",
          version: "0.1.0",
          timestamp: new Date().toISOString(),
        });
      }
      if (url.endsWith("/api/ingest")) {
        return jsonResponse(ingestPayload);
      }
      if (url.endsWith("/api/sessions/live-session-42/architecture")) {
        return jsonResponse(archPayload);
      }
      if (url.endsWith("/api/sessions/live-session-42/pr-analysis")) {
        return jsonResponse(prAnalysisPayload);
      }
      if (url.endsWith("/api/sessions/live-session-42/connections")) {
        return jsonResponse(connPayload);
      }
      if (url.endsWith("/api/sessions/live-session-42/ask")) {
        askBodies.push(JSON.parse(String(init?.body ?? "{}")) as { query?: string; history?: unknown[] });
        return jsonResponse(askPayloadFirst);
      }
      if (url.includes("/api/sessions/live-session-42/pr-diff")) {
        return jsonResponse({
          path: "src/router.ts",
          diff: "@@ -1,2 +1,3 @@\n-return null;\n+return new Context(req);",
        });
      }
      if (url.includes("/api/sessions/live-session-42/file")) {
        return jsonResponse(filePayload);
      }
      return jsonResponse({ error: "Not found" }, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    await screen.findByText(/API online/);

    const input = screen.getByLabelText(/GitHub repository or pull request URL/i);
    fireEvent.change(input, {
      target: { value: "https://github.com/honojs/hono/pull/3900" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Analyze$/i }));

    expect(await screen.findByText("honojs/hono")).toBeTruthy();
    expect(screen.getByText("PR #3900")).toBeTruthy();
    expect(screen.getByText("42 files")).toBeTruthy();
    expect(screen.getByText("3,150 lines")).toBeTruthy();
    expect(screen.getByText("250,000 / 1M tok")).toBeTruthy();

    // Auto PR analysis completes -> header badge & pulsing blast radius node appear
    expect(await screen.findByText("High Blast Radius")).toBeTruthy();
    const routerNode = await screen.findByTestId("module-node-router-core");
    expect(routerNode.getAttribute("data-blast")).toBe("high");

    // Toggle PR Impact Only dims unaffected nodes
    fireEvent.click(screen.getByRole("button", { name: /PR Impact Only/i }));
    expect(screen.getByTestId("module-node-request-context").getAttribute("data-highlight")).toBe("dimmed");
    fireEvent.click(screen.getByRole("button", { name: /PR Impact Only/i }));

    // Trigger connection explanation via Explain Connection button
    fireEvent.click(screen.getByRole("button", { name: /Explain Connection/i }));

    expect(
      await screen.findByText(/Router Core instantiates Request Context/i),
    ).toBeTruthy();
    expect(screen.getByText("Gemini cache: 94% hit")).toBeTruthy();

    // Click live citation -> fetches GET /api/sessions/live-session-42/file and can toggle PR Diff
    fireEvent.click(
      screen.getByRole("button", { name: /src\/router\.ts:2-3/i }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: /Code citation drawer for src\/router\.ts/i,
    });
    await waitFor(() => {
      expect(dialog.textContent).toContain("return new Context(req)");
    });
    fireEvent.click(screen.getByRole("button", { name: /^PR Diff$/i }));
    const diffTable = await screen.findByTestId("pr-diff-table");
    expect(diffTable.textContent).toContain("+return new Context(req);");
    fireEvent.click(screen.getByRole("button", { name: /Close code drawer/i }));

    // Switch to PR Review tab and inspect Guided Reviewer Walkthrough
    fireEvent.click(screen.getByRole("tab", { name: /PR Review/i }));
    expect(await screen.findByText(/Guided Reviewer Walkthrough/i)).toBeTruthy();
    fireEvent.click(screen.getByText(/Inspect cache check in dispatch/i));
    expect(
      await screen.findByRole("dialog", {
        name: /Code citation drawer for src\/router\.ts/i,
      }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Close code drawer/i }));

    // Switch to Ask & Implement -> PR quick-ask chips render & submit query
    fireEvent.click(screen.getByRole("tab", { name: /Ask & Implement/i }));
    expect(screen.getByRole("button", { name: /Does this PR break any downstream callers\?/i })).toBeTruthy();
    const askInput = screen.getByLabelText(/Implementation question input/i);
    fireEvent.change(askInput, { target: { value: "Where do I add a route?" } });
    fireEvent.click(screen.getByRole("button", { name: /^Ask$/i }));

    expect(
      await screen.findByText(/Register new routes on the router core/i),
    ).toBeTruthy();
    expect(askBodies[0]?.query).toBe("Where do I add a route?");
    expect(askBodies[0]?.history).toBeUndefined();
    expect(screen.getByText("Gemini cache: 96% hit")).toBeTruthy();

    // Second turn sends prior conversation history
    fireEvent.change(askInput, { target: { value: "What about 404 handling?" } });
    fireEvent.click(screen.getByRole("button", { name: /^Ask$/i }));

    await waitFor(() => {
      expect(askBodies).toHaveLength(2);
    });
    expect(askBodies[1]?.history).toHaveLength(2);

    // Click verified citation from Ask & Implement -> opens drawer with GitHub permalink
    fireEvent.click(
      screen.getAllByRole("button", { name: /src\/router\.ts:2-3/i })[0],
    );
    const askDialog = await screen.findByRole("dialog", {
      name: /Code citation drawer for src\/router\.ts/i,
    });
    expect(askDialog.querySelector('a[href*="honojs/hono/blob/deadbeef1234/src/router.ts#L2-L3"]')).toBeTruthy();
  });

  it("validates non-GitHub URLs before calling /api/ingest", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        status: "ok",
        version: "0.1.0",
        timestamp: new Date().toISOString(),
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<App />);
    await screen.findByText(/API online/);

    const input = screen.getByLabelText(/GitHub repository or pull request URL/i);
    fireEvent.change(input, { target: { value: "https://gitlab.com/org/repo" } });
    fireEvent.click(screen.getByRole("button", { name: /^Analyze$/i }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("github.com");
    expect(fetchMock).toHaveBeenCalledTimes(1); // Only /api/health was called
  });

  it("handles SSE ingestion stream, Cmd/Ctrl+K shortcut, Esc drawer hierarchy, and file exports", async () => {
    const encoder = new TextEncoder();
    const sseChunks = [
      'event: stage\ndata: {"stage":"fetching_metadata","label":"Fetching repo metadata"}\n\n',
      'event: stage\ndata: {"stage":"downloading_tarball","label":"Downloading tarball"}\n\n',
      'event: stage\ndata: {"stage":"filtering_files","label":"Filtering & line-stamping files"}\n\n',
      `event: complete\ndata: ${JSON.stringify({
        sessionId: "sse-session-1",
        repo: {
          owner: "acme",
          repo: "stream-app",
          defaultBranch: "main",
          description: null,
          language: "TypeScript",
          stars: 5,
          forks: 1,
          pushedAt: "2026-12-01T00:00:00Z",
          headSha: "sse123456789",
        },
        stats: { fileCount: 3, totalLines: 60, estimatedTokens: 1200, skippedCount: 0 },
        fileTree: ["src/index.ts"],
        skippedFiles: [],
      })}\n\n`,
    ];

    const archPayload: ArchitectureResponse = {
      architectureMap: {
        repoSummary: "SSE test app.",
        techStack: ["TypeScript"],
        entryPoints: [
          {
            filePath: "src/index.ts",
            startLine: 1,
            endLine: 3,
            symbol: "main",
            reason: "Entry",
            verified: true,
          },
        ],
        nodes: [
          {
            id: "core",
            label: "Core",
            layer: "backend",
            summary: "App core.",
            files: ["src/index.ts"],
            keyExports: ["main"],
          },
        ],
        edges: [],
      },
      usage: { promptTokenCount: 1200, cachedContentTokenCount: 0, candidatesTokenCount: 100 },
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/health")) {
        return jsonResponse({ status: "ok", version: "0.1.0", timestamp: new Date().toISOString() });
      }
      if (url.endsWith("/api/ingest/stream")) {
        let idx = 0;
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "text/event-stream" }),
          body: {
            getReader: () => ({
              read: async () => {
                if (idx < sseChunks.length) {
                  return { value: encoder.encode(sseChunks[idx++]), done: false };
                }
                return { value: undefined, done: true };
              },
            }),
          },
        });
      }
      if (url.endsWith("/api/sessions/sse-session-1/architecture")) {
        return jsonResponse(archPayload);
      }
      if (url.includes("/api/sessions/sse-session-1/file")) {
        return jsonResponse({ content: "export function main() {\n  return true;\n}", lineCount: 3 });
      }
      return jsonResponse({ error: "Not found" }, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    const createObjectURL = vi.fn(() => "blob:mock-url");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(<App />);
    await screen.findByText(/API online/);

    fireEvent.change(screen.getByLabelText(/GitHub repository or pull request URL/i), {
      target: { value: "https://github.com/acme/stream-app" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Analyze$/i }));

    expect(await screen.findByText("acme/stream-app")).toBeTruthy();
    const coreNode = await screen.findByTestId("module-node-core");

    // Export .mmd and .md trigger file downloads
    fireEvent.click(screen.getByRole("button", { name: /Export Mermaid diagram/i }));
    fireEvent.click(screen.getByRole("button", { name: /Export Onboarding Guide/i }));
    expect(createObjectURL).toHaveBeenCalledTimes(2);
    expect(clickSpy).toHaveBeenCalledTimes(2);

    // Open node inspector + code citation drawer, then test Esc hierarchy (closes drawer first, then inspector)
    fireEvent.click(coreNode);
    expect(await screen.findByRole("complementary", { name: /Module inspector for Core/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /src\/index\.ts/i }));
    expect(await screen.findByRole("dialog", { name: /Code citation drawer for src\/index\.ts/i })).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(screen.getByRole("complementary", { name: /Module inspector for Core/i })).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("complementary")).toBeNull();
    });

    // Cmd/Ctrl+K switches to Ask & Implement and focuses the textarea
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const askInput = await screen.findByLabelText(/Implementation question input/i);
    await waitFor(() => {
      expect(document.activeElement).toBe(askInput);
    });

    clickSpy.mockRestore();
  });
});
