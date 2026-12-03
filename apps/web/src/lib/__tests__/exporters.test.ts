import { describe, expect, it } from "vitest";
import {
  generateMermaidFlowchart,
  generateOnboardingMarkdown,
} from "../exporters.js";
import { MOCK_PR_WORKSPACE_DATA } from "../mockWorkspace.js";

describe("Onboarding export generators", () => {
  it("generates a valid Mermaid flowchart grouped by layer subgraphs", () => {
    const mmd = generateMermaidFlowchart(MOCK_PR_WORKSPACE_DATA.architectureMap);
    expect(mmd.startsWith("flowchart TD")).toBe(true);
    expect(mmd).toContain('subgraph layer_frontend["Frontend"]');
    expect(mmd).toContain('subgraph layer_backend["Backend"]');
    expect(mmd).toContain('subgraph layer_data["Data"]');
    expect(mmd).toContain('n_checkout_ui["Checkout UI (1 file)"]');
    expect(mmd).toContain('n_checkout_ui -->|"HTTP API"| n_orders_api');
  });

  it("generates ONBOARDING.md including repo summary, entry points, modules, and PR walkthrough", () => {
    const md = generateOnboardingMarkdown({
      repo: MOCK_PR_WORKSPACE_DATA.ingest.repo,
      pr: MOCK_PR_WORKSPACE_DATA.ingest.pr,
      architectureMap: MOCK_PR_WORKSPACE_DATA.architectureMap,
      prAnalysis: MOCK_PR_WORKSPACE_DATA.prAnalysis,
    });

    expect(md).toContain("# acme/commerce-core — Architecture & Onboarding Guide");
    expect(md).toContain("## Tech Stack");
    expect(md).toContain("## Entry Points");
    expect(md).toContain("`apps/web/src/components/CheckoutPanel.tsx:9-23`");
    expect(md).toContain("## Architectural Modules");
    expect(md).toContain("## Module Dependencies");
    expect(md).toContain("## PR #418 Blast-Radius & Walkthrough");
    expect(md).toContain("- **Blast Radius**: MEDIUM");
    expect(md).toContain("### Guided Reviewer Walkthrough");
  });
});
