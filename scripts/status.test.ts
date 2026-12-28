import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildStatusSnapshot, renderStatusMarkdown } from "./status";

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("status CLI", () => {
  test("aggregates milestones, verified specs, glossary count, and project URL without network", () => {
    const root = mkdtempSync(join(tmpdir(), "boiuna-status-"));
    tempDirs.push(root);
    const lago = join(root, "lago");
    mkdirSync(join(lago, "docs", "milestones"), { recursive: true });
    mkdirSync(join(lago, "docs", "specs"), { recursive: true });
    mkdirSync(join(lago, "docs", "tasks"), { recursive: true });
    writeFileSync(
      join(lago, "docs", "glossary.yaml"),
      [
        "schema_version: glossary/1",
        "repo: lago",
        'updated: "2026-12-28"',
        "terms:",
        "  - term: ADLC",
        "    definition: Agentic Development Lifecycle.",
        "    owner_repo: lago",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(lago, "docs", "milestones", "alpha.yaml"),
      [
        "schema_version: milestone/1",
        "id: LAG-M-ALPHA",
        "version: alpha",
        "kind: capacity",
        "repo: lago",
        "scope: global",
        "title: Alpha",
        "objective: Boot brain.",
        "depends_on: []",
        "in_scope:",
        "  - Docs",
        "out_of_scope:",
        "  - None",
        "exit_criteria:",
        "  - id: EC-1",
        "    statement: Done",
        "    metric: ok",
        '    threshold: "== 1"',
        "    proof: test",
        "nfr_tradeoffs:",
        "  improves:",
        "    - Clarity",
        "  degrades:",
        "    - None",
        "  mitigation: None",
        "specs:",
        "  - LAG-S-001",
        "status: done",
        'updated: "2026-12-28"',
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(lago, "docs", "specs", "LAG-S-001.yaml"),
      [
        "schema_version: spec/1",
        "id: LAG-S-001",
        "repo: lago",
        "milestone: LAG-M-ALPHA",
        "title: Brain Foundation",
        "why: Centralize Plane 1.",
        "delivery: verified",
        "risk_class: low",
        "owner_only: false",
        "depends_on: []",
        "in_scope:",
        "  - Docs",
        "out_of_scope:",
        "  - None",
        "anchors:",
        "  - path: AGENTS.md",
        "    symbol: reading_order",
        "    kind: file_new",
        "verify_layers:",
        "  - schema",
        "acs:",
        "  - id: AC-1",
        "    layer: schema",
        "    statement: Valid",
        "    oracle: exit 0",
        "    recipe: bun test",
        '    threshold: "100%"',
        "tasks: []",
        'updated: "2026-12-28"',
      ].join("\n"),
      "utf8",
    );

    const snap = buildStatusSnapshot({
      brainPath: lago,
      repoPaths: [],
      projectUrl: "https://github.com/orgs/Xbuka/projects/1",
      includeGithub: false,
    });
    expect(snap.glossaryTerms).toBe(1);
    expect(snap.repos[0].specsVerified).toBe(1);
    const md = renderStatusMarkdown(snap);
    expect(md).toContain("https://github.com/orgs/Xbuka/projects/1");
    expect(md).toContain("`LAG-M-ALPHA`");
    expect(md).toContain("1/1");
  });
});
