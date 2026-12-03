import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ArchitectureCanvas } from "../ArchitectureCanvas.js";
import { CodeCitationDrawer } from "../CodeCitationDrawer.js";
import { ImplementationChatPanel } from "../ImplementationChatPanel.js";
import { PrOnboardingPanel } from "../PrOnboardingPanel.js";
import { RepoInputHeader } from "../RepoInputHeader.js";
import {
  MOCK_PR_WORKSPACE_DATA,
  MOCK_WORKSPACE_DATA,
  buildMockAskResponse,
} from "../../lib/mockWorkspace.js";

function installDomPolyfills() {
  class MockResizeObserver {
    private readonly cb: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb;
    }
    observe(target: Element) {
      queueMicrotask(() => {
        act(() => {
          this.cb(
            [
              {
                target,
                contentRect: {
                  x: 0,
                  y: 0,
                  width: 1200,
                  height: 800,
                  top: 0,
                  right: 1200,
                  bottom: 800,
                  left: 0,
                  toJSON: () => ({}),
                },
                borderBoxSize: [],
                contentBoxSize: [],
                devicePixelContentBoxSize: [],
              } as unknown as ResizeObserverEntry,
            ],
            this as unknown as ResizeObserver,
          );
        });
      });
    }
    unobserve() {}
    disconnect() {}
  }

  vi.stubGlobal("ResizeObserver", MockResizeObserver);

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

  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(280);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(114);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const isHandle = this.classList?.contains("react-flow__handle");
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      width: isHandle ? 8 : 280,
      height: isHandle ? 8 : 114,
      right: isHandle ? 8 : 280,
      bottom: isHandle ? 8 : 114,
      toJSON: () => ({}),
    };
  });
}

beforeEach(() => {
  installDomPolyfills();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  cleanup();
});

describe("ArchitectureCanvas controls, edges, and hover behavior", () => {
  it("filters nodes by layer chips, highlights search matches, toggles layout, and clicks animated edges", async () => {
    const onSelectNode = vi.fn();
    const onSelectEdge = vi.fn();

    render(
      <div style={{ width: 1200, height: 800 }}>
        <ArchitectureCanvas
          architectureMap={MOCK_WORKSPACE_DATA.architectureMap}
          selectedNodeId={null}
          selectedEdgeId={null}
          onSelectNode={onSelectNode}
          onSelectEdge={onSelectEdge}
          onOpenConnectionPicker={vi.fn()}
          onClearSelection={vi.fn()}
        />
      </div>,
    );

    // All 7 nodes visible initially
    expect(screen.getByTestId("module-node-checkout-ui")).toBeTruthy();
    expect(screen.getByTestId("module-node-orders-api")).toBeTruthy();
    expect(screen.getByTestId("module-node-runtime-infra")).toBeTruthy();

    // Animated labeled edges render inside React Flow and dispatch onSelectEdge on click
    const httpEdgeBadge = await screen.findByTestId("edge-label-edge-ui-api");
    expect(httpEdgeBadge.textContent).toBe("HTTP API");
    expect(screen.getByTestId("edge-label-edge-api-db").textContent).toBe("DB query");
    expect(screen.getByTestId("edge-label-edge-api-events").textContent).toBe("event");
    expect(screen.getByTestId("edge-label-edge-ui-shared").textContent).toBe("imports");

    fireEvent.click(httpEdgeBadge);
    expect(onSelectEdge).toHaveBeenCalledWith(
      expect.objectContaining({ id: "edge-ui-api", relationship: "HTTP API" }),
    );

    // Toggle layout direction
    const lrBtn = screen.getByRole("button", { name: /Left-Right/i });
    fireEvent.click(lrBtn);
    expect(lrBtn.getAttribute("aria-pressed")).toBe("true");

    // Search dims unrelated nodes and highlights matching node
    const searchInput = screen.getByLabelText(/Search architecture nodes/i);
    fireEvent.change(searchInput, { target: { value: "Stripe" } });
    expect(
      screen.getByTestId("module-node-stripe-billing").getAttribute("data-highlight"),
    ).toBe("active");
    expect(
      screen.getByTestId("module-node-checkout-ui").getAttribute("data-highlight"),
    ).toBe("dimmed");
    fireEvent.click(screen.getByRole("button", { name: /Clear node search/i }));

    // Hover highlights direct neighbors and dims unrelated nodes
    const uiNode = screen.getByTestId("module-node-checkout-ui");
    fireEvent.mouseEnter(uiNode);
    expect(
      screen.getByTestId("module-node-checkout-ui").getAttribute("data-highlight"),
    ).toBe("active");
    expect(
      screen.getByTestId("module-node-orders-api").getAttribute("data-highlight"),
    ).toBe("neighbor");
    expect(
      screen.getByTestId("module-node-runtime-infra").getAttribute("data-highlight"),
    ).toBe("dimmed");
    fireEvent.mouseLeave(uiNode);
    expect(
      screen.getByTestId("module-node-runtime-infra").getAttribute("data-highlight"),
    ).toBe("default");

    // Filter by Data layer chip
    const layerGroup = screen.getByRole("group", { name: /Filter modules by layer/i });
    fireEvent.click(within(layerGroup).getByRole("button", { name: /Data/i }));
    expect(screen.getByTestId("module-node-orders-db")).toBeTruthy();
    expect(screen.queryByTestId("module-node-checkout-ui")).toBeNull();

    // Reset via All chip
    fireEvent.click(within(layerGroup).getByRole("button", { name: /^All/i }));
    expect(screen.getByTestId("module-node-checkout-ui")).toBeTruthy();

    // MiniMap and Fit View controls render
    expect(screen.getByRole("button", { name: /Fit graph to view/i })).toBeTruthy();
    expect(document.querySelector(".react-flow__minimap")).toBeTruthy();
  });

  it("triggers repo ingest when clicking a demo preset button and renders 1M context window bar", () => {
    const onIngestUrl = vi.fn();

    render(
      <RepoInputHeader
        health={{
          kind: "ok",
          payload: { status: "ok", version: "0.1.0", timestamp: new Date().toISOString() },
        }}
        phase="ready"
        statusMessage={null}
        errorMessage={null}
        ingestData={MOCK_WORKSPACE_DATA.ingest}
        usage={MOCK_WORKSPACE_DATA.connectionUsage}
        isMockMode={false}
        onIngestUrl={onIngestUrl}
        onLoadMockWorkspace={vi.fn()}
      />,
    );

    const bar = screen.getByRole("progressbar", {
      name: /Estimated tokens vs 1M context window/i,
    });
    expect(bar.getAttribute("aria-valuenow")).toBe("184200");
    expect(bar.getAttribute("aria-valuemax")).toBe("1000000");
    expect(screen.getByText("Gemini cache: 95% hit")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /colinhacks\/zod/i }));
    expect(onIngestUrl).toHaveBeenCalledWith("https://github.com/colinhacks/zod");
  });

  it("renders CodeCitationDrawer with line gutter, scroll, copy path:lines, and GitHub permalink", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    const targetFile = "apps/api/src/routes/orders.ts";
    render(
      <CodeCitationDrawer
        target={{
          filePath: targetFile,
          startLine: 7,
          endLine: 11,
          symbol: "ordersRouter",
          reason: "Validates incoming request body with Zod.",
          verified: true,
        }}
        repo={MOCK_WORKSPACE_DATA.ingest.repo}
        gitRef={MOCK_WORKSPACE_DATA.ingest.repo.headSha}
        loading={false}
        error={null}
        fileData={MOCK_WORKSPACE_DATA.files[targetFile]}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", {
      name: /Code citation drawer for apps\/api\/src\/routes\/orders\.ts/i,
    });
    expect(dialog.textContent).toContain("ordersRouter");
    expect(dialog.textContent).toContain("Validates incoming request body with Zod.");
    expect(dialog.textContent).toContain("Verified");
    expect(scrollIntoView).toHaveBeenCalled();

    // Check line range highlighting 7..11
    expect(dialog.querySelector('tr[data-line="7"]')?.getAttribute("data-highlighted")).toBe("true");
    expect(dialog.querySelector('tr[data-line="11"]')?.getAttribute("data-highlighted")).toBe("true");
    expect(dialog.querySelector('tr[data-line="6"]')?.getAttribute("data-highlighted")).toBe("false");

    const ghLink = screen.getByRole("link", { name: /Open on GitHub/i });
    expect(ghLink.getAttribute("href")).toBe(
      "https://github.com/acme/commerce-core/blob/8f3c21a9e74b/apps/api/src/routes/orders.ts#L7-L11",
    );

    fireEvent.click(screen.getByRole("button", { name: /Copy path:lines/i }));
    expect(writeText).toHaveBeenCalledWith("apps/api/src/routes/orders.ts:7-11");
    await waitFor(() => {
      expect(dialog.querySelector('tr[data-line="7"]')?.textContent).toContain("ordersRouter");
    });
  });

  it("renders ImplementationChatPanel verified and unverified citation badges and starter chips", () => {
    const onAsk = vi.fn();
    const onFocusModule = vi.fn();
    const onOpenCitation = vi.fn();
    const mockTurn = buildMockAskResponse("Where do I add a new endpoint?", 0);
    mockTurn.answer.implementationSteps[0].targetCitations.push({
      filePath: "apps/api/src/missing.ts",
      startLine: 1,
      endLine: 3,
      reason: "Unverified fallback citation test.",
      verified: false,
    });

    render(
      <ImplementationChatPanel
        architectureMap={MOCK_WORKSPACE_DATA.architectureMap}
        turns={[
          {
            id: "t1",
            query: "Where do I add a new endpoint?",
            answer: mockTurn.answer,
            usage: mockTurn.usage,
            previousUsage: MOCK_WORKSPACE_DATA.initialUsage,
          },
        ]}
        loading={false}
        error={null}
        pendingQuery={null}
        activeCitation={null}
        onAsk={onAsk}
        onFocusModule={onFocusModule}
        onOpenCitation={onOpenCitation}
      />,
    );

    expect(screen.getByText(/Direct Architectural Answer/i)).toBeTruthy();
    expect(screen.getByText(/96% cache hit/i)).toBeTruthy();

    const verifiedChip = screen.getByRole("button", {
      name: /packages\/shared\/src\/contracts\.ts:3-15/i,
    });
    expect(verifiedChip.textContent).toContain("Verified");
    fireEvent.click(verifiedChip);
    expect(onOpenCitation).toHaveBeenCalled();

    const unverifiedChip = screen.getByRole("button", {
      name: /apps\/api\/src\/missing\.ts:1-3/i,
    });
    expect(unverifiedChip.textContent).toContain("Unverified");

    fireEvent.click(screen.getByRole("button", { name: /Shared Contracts/i }));
    expect(onFocusModule).toHaveBeenCalledWith("Shared Contracts");
  });

  it("supports PR Impact Only toggle on canvas, Full File | PR Diff toggle in drawer, and PrOnboardingPanel walkthrough", () => {
    const onTogglePrImpactOnly = vi.fn();
    const prAnalysis = MOCK_PR_WORKSPACE_DATA.prAnalysis!;

    render(
      <div style={{ width: 1200, height: 800 }}>
        <ArchitectureCanvas
          architectureMap={MOCK_PR_WORKSPACE_DATA.architectureMap}
          selectedNodeId={null}
          selectedEdgeId={null}
          changedFiles={MOCK_PR_WORKSPACE_DATA.ingest.pr?.changedFiles}
          prAnalysis={prAnalysis}
          prImpactOnly={false}
          onTogglePrImpactOnly={onTogglePrImpactOnly}
          onSelectNode={vi.fn()}
          onSelectEdge={vi.fn()}
          onOpenConnectionPicker={vi.fn()}
          onClearSelection={vi.fn()}
        />
      </div>,
    );

    expect(screen.getByTestId("module-node-shared-contracts").getAttribute("data-blast")).toBe("medium");
    expect(screen.getByTestId("module-node-orders-db").getAttribute("data-blast")).toBe("none");

    const impactBtn = screen.getByRole("button", { name: /PR Impact Only/i });
    fireEvent.click(impactBtn);
    expect(onTogglePrImpactOnly).toHaveBeenCalledTimes(1);

    cleanup();

    // Test Full File | PR Diff toggle in CodeCitationDrawer
    const targetFile = "packages/shared/src/contracts.ts";
    const onRequestPrDiff = vi.fn();
    render(
      <CodeCitationDrawer
        target={{ filePath: targetFile, startLine: 3, endLine: 9 }}
        repo={MOCK_PR_WORKSPACE_DATA.ingest.repo}
        gitRef={MOCK_PR_WORKSPACE_DATA.ingest.pr?.headSha}
        loading={false}
        error={null}
        fileData={MOCK_PR_WORKSPACE_DATA.files[targetFile]}
        isPrChangedFile
        prDiff={MOCK_PR_WORKSPACE_DATA.ingest.pr?.diffs[targetFile] ?? null}
        onRequestPrDiff={onRequestPrDiff}
        onClose={vi.fn()}
      />,
    );

    const diffBtn = screen.getByRole("button", { name: /^PR Diff$/i });
    fireEvent.click(diffBtn);
    expect(onRequestPrDiff).toHaveBeenCalledWith(targetFile);
    const diffTable = screen.getByTestId("pr-diff-table");
    expect(diffTable.querySelector('tr[data-diff-kind="add"]')?.textContent).toContain('"USD", "EUR"');
    expect(diffTable.querySelector('tr[data-diff-kind="del"]')?.textContent).toContain("currency: z.string()");

    cleanup();

    // Test PrOnboardingPanel Guided Walkthrough & PR Q&A chips
    const onInspectWalkthroughStep = vi.fn();
    render(
      <PrOnboardingPanel
        architectureMap={MOCK_PR_WORKSPACE_DATA.architectureMap}
        prDiff={MOCK_PR_WORKSPACE_DATA.ingest.pr ?? null}
        prAnalysis={prAnalysis}
        loading={false}
        error={null}
        onIngestPrUrl={vi.fn()}
        onLoadSamplePr={vi.fn()}
        onRetryAnalysis={vi.fn()}
        onFocusModule={vi.fn()}
        onInspectWalkthroughStep={onInspectWalkthroughStep}
        onOpenDiffFile={vi.fn()}
      />,
    );

    expect(screen.getByText(/Medium Blast Radius/i)).toBeTruthy();
    expect(screen.getByText(/0\/2 reviewed/i)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Mark step 1 reviewed/i));
    expect(screen.getByText(/1\/2 reviewed/i)).toBeTruthy();

    fireEvent.click(screen.getByText(/Review tightened currency contract/i));
    expect(onInspectWalkthroughStep).toHaveBeenCalledWith(
      prAnalysis.walkthroughSteps[0].citation,
      "shared-contracts",
    );

    cleanup();

    render(
      <ImplementationChatPanel
        architectureMap={MOCK_PR_WORKSPACE_DATA.architectureMap}
        turns={[]}
        loading={false}
        error={null}
        pendingQuery={null}
        activeCitation={null}
        isPrSession
        onAsk={vi.fn()}
        onFocusModule={vi.fn()}
        onOpenCitation={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /Does this PR break any downstream callers\?/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Where should I add regression tests for this PR\?/i })).toBeTruthy();
  });

  it("supports Subfolder Path, skipped files breakdown, 429 GITHUB_TOKEN banner, and export buttons", () => {
    const onIngestUrl = vi.fn();
    const onExportMermaid = vi.fn();
    const onExportGuide = vi.fn();

    render(
      <RepoInputHeader
        health={{
          kind: "ok",
          payload: { status: "ok", version: "0.1.0", timestamp: new Date().toISOString() },
        }}
        phase="error"
        statusMessage={null}
        errorMessage="GitHub API rate limit exceeded"
        errorStatus={429}
        ingestData={{
          ...MOCK_WORKSPACE_DATA.ingest,
          stats: { ...MOCK_WORKSPACE_DATA.ingest.stats, skippedCount: 2 },
          skippedFiles: ["budget:packages/legacy/a.ts", "budget:packages/legacy/b.ts"],
        }}
        hasArchitectureMap
        usage={MOCK_WORKSPACE_DATA.connectionUsage}
        isMockMode={false}
        onIngestUrl={onIngestUrl}
        onLoadMockWorkspace={vi.fn()}
        onExportMermaid={onExportMermaid}
        onExportGuide={onExportGuide}
      />,
    );

    expect(screen.getByRole("alert").textContent).toContain("GITHUB_TOKEN");

    fireEvent.click(screen.getByRole("button", { name: /2 skipped/i }));
    expect(screen.getByLabelText(/Pruned directories and skipped files/i).textContent).toContain(
      "packages/legacy",
    );

    fireEvent.click(screen.getByRole("button", { name: /Export Mermaid diagram/i }));
    fireEvent.click(screen.getByRole("button", { name: /Export Onboarding Guide/i }));
    expect(onExportMermaid).toHaveBeenCalledTimes(1);
    expect(onExportGuide).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText(/GitHub repository or pull request URL/i), {
      target: { value: "https://github.com/acme/monorepo" },
    });
    fireEvent.change(screen.getByLabelText(/Optional subfolder path/i), {
      target: { value: "packages/core" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Analyze$/i }));
    expect(onIngestUrl).toHaveBeenCalledWith("https://github.com/acme/monorepo", "packages/core");
  });
});
