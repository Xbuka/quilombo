import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderContractMarkdown } from "./render_pr_artifacts";

const tempDirs: string[] = [];

function makeRepo(objective: string): string {
  const root = mkdtempSync(join(tmpdir(), "boiuna-contract-"));
  tempDirs.push(root);
  const repo = join(root, "quilombo");
  mkdirSync(join(repo, "docs", "milestones"), { recursive: true });
  mkdirSync(join(repo, "docs", "specs"), { recursive: true });
  mkdirSync(join(repo, "docs", "tasks"), { recursive: true });
  writeFileSync(
    join(repo, "docs", "intent.md"),
    [
      "---",
      "type: Intent",
      "id: QUI-INT-001",
      'title: "Sample Intent"',
      'description: "Verify deterministic Contract rendering."',
      "---",
      "# Intent",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(repo, "docs", "milestones", "alpha.yaml"),
    [
      "schema_version: milestone/1",
      "id: QUI-M-ALPHA",
      "version: alpha",
      "kind: capacity",
      "repo: quilombo",
      "scope: global",
      "title: Sample Alpha",
      `objective: "${objective}"`,
      "depends_on: []",
      "in_scope:",
      "  - Render contract artifact",
      "out_of_scope:",
      "  - Mutate main",
      "exit_criteria:",
      "  - id: EC-1",
      "    statement: Renders cleanly",
      "    metric: contract_ok",
      '    threshold: "== 1"',
      "    proof: bun test",
      "nfr_tradeoffs:",
      "  improves:",
      "    - Deterministic contract auditability",
      "  degrades:",
      "    - None",
      "  mitigation: Automated schema validation",
      "specs:",
      "  - QUI-S-001",
      "status: active",
      "related: []",
      'updated: "2026-12-28"',
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(repo, "docs", "specs", "QUI-S-001.yaml"),
    [
      "schema_version: spec/1",
      "id: QUI-S-001",
      "repo: quilombo",
      "app: ci",
      "milestone: QUI-M-ALPHA",
      "title: Sample Spec",
      "why: Test contract rendering.",
      "delivery: draft",
      "risk_class: low",
      "owner_only: false",
      "depends_on: []",
      "in_scope:",
      "  - Render markdown",
      "out_of_scope:",
      "  - Publish directly",
      "anchors:",
      "  - path: scripts/render_pr_artifacts.ts",
      "    symbol: renderContractMarkdown",
      "    kind: function",
      "verify_layers:",
      "  - unit",
      "  - schema",
      "acs:",
      "  - id: AC-1",
      "    layer: schema",
      "    statement: Includes Intent, Spec, AST anchors, and Task",
      "    oracle: text assertions",
      "    recipe: bun test",
      '    threshold: "100%"',
      "tasks:",
      "  - QUI-T-001-01",
      'updated: "2026-12-28"',
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(repo, "docs", "tasks", "QUI-T-001-01.yaml"),
    [
      "schema_version: task/1",
      "id: QUI-T-001-01",
      "spec: QUI-S-001",
      "milestone: QUI-M-ALPHA",
      "repo: quilombo",
      "title: Sample Task",
      "objective: Verify task rendering.",
      "executor_hint: local",
      "acs:",
      "  - AC-1",
      "anchors:",
      "  - path: scripts/render_pr_artifacts.ts",
      "    symbol: renderContractMarkdown",
      "    kind: function",
      "touch:",
      "  - scripts/render_pr_artifacts.ts",
      "tests_frozen: []",
      "verify_commands:",
      "  - bun test",
      "done_when: Rendered cleanly.",
      "max_diff_lines: 100",
      'updated: "2026-12-28"',
    ].join("\n"),
    "utf8",
  );
  return repo;
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("render_pr_artifacts", () => {
  test("renders Intent, Milestone, Spec, AST anchors, ACs, and Task deterministically", () => {
    const repo = makeRepo("Build deterministic contract view.");
    const md = renderContractMarkdown({ repoPath: repo, milestone: "alpha" });
    expect(md).toContain("QUI-INT-001");
    expect(md).toContain("QUI-M-ALPHA");
    expect(md).toContain("QUI-S-001");
    expect(md).toContain("QUI-T-001-01");
    expect(md).toContain("scripts/render_pr_artifacts.ts");
    expect(md).toContain("renderContractMarkdown");
    expect(md).toContain("AC-1");
  });

  test("refuses local home paths fail-closed", () => {
    const badPath = `${"/home"}/dev/secret`;
    const repo = makeRepo(`Leaks ${badPath}`);
    expect(() => renderContractMarkdown({ repoPath: repo, milestone: "alpha" })).toThrow(/home path|ADLC validation failed/);
  });

  test("renders cross-repo AST anchor and injects only matched glossary terms", () => {
    const repo = makeRepo("Build deterministic ADLC contract view.");
    const brainRoot = mkdtempSync(join(tmpdir(), "boiuna-brain-"));
    tempDirs.push(brainRoot);
    mkdirSync(join(brainRoot, "docs"), { recursive: true });
    writeFileSync(
      join(brainRoot, "docs", "glossary.yaml"),
      [
        "schema_version: glossary/1",
        "repo: lago",
        'updated: "2026-12-28"',
        "terms:",
        "  - term: ADLC",
        "    definition: Agentic Development Lifecycle.",
        "    owner_repo: lago",
        "    aliases_forbidden:",
        "      - ad-hoc loop",
        "  - term: UnrelatedTokenXYZ",
        "    definition: Should not be injected when absent.",
        "    owner_repo: paje",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(repo, "docs", "specs", "QUI-S-001.yaml"),
      [
        "schema_version: spec/1",
        "id: QUI-S-001",
        "repo: quilombo",
        "app: ci",
        "milestone: QUI-M-ALPHA",
        "title: Sample Spec",
        "why: Test cross-repo anchor.",
        "delivery: draft",
        "risk_class: low",
        "owner_only: false",
        "depends_on: []",
        "in_scope:",
        "  - Render markdown",
        "out_of_scope:",
        "  - Publish directly",
        "anchors:",
        "  - repo: chapeleira",
        "    path: crates/hkit-cli/src/run_record.rs",
        "    symbol: resolve_repo_name",
        "    kind: function",
        "verify_layers:",
        "  - unit",
        "acs:",
        "  - id: AC-1",
        "    layer: schema",
        "    statement: Includes cross-repo anchor",
        "    oracle: text assertions",
        "    recipe: bun test",
        '    threshold: "100%"',
        "tasks:",
        "  - QUI-T-001-01",
        'updated: "2026-12-28"',
      ].join("\n"),
      "utf8",
    );
    const md = renderContractMarkdown({ repoPath: repo, milestone: "alpha", brainPath: brainRoot });
    expect(md).toContain("`chapeleira::crates/hkit-cli/src/run_record.rs` :: `resolve_repo_name`");
    expect(md).toContain("## Domain Glossary (Matched Terms)");
    expect(md).toContain("`ADLC`");
    expect(md).not.toContain("UnrelatedTokenXYZ");
  });
});
