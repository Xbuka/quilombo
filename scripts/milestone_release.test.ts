import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildMilestoneRelease, mapMilestoneToTag } from "./milestone_release";

const tempDirs: string[] = [];

function createTempRepo(name = "quilombo", branch = "feat/alpha"): string {
  const root = mkdtempSync(join(tmpdir(), "boiuna-rel-"));
  tempDirs.push(root);
  const repo = join(root, name);
  mkdirSync(join(repo, "docs", "milestones"), { recursive: true });
  mkdirSync(join(repo, "docs", "specs"), { recursive: true });
  mkdirSync(join(repo, "docs", "tasks"), { recursive: true });
  writeFileSync(
    join(repo, "docs", "milestones", "alpha.yaml"),
    [
      "schema_version: milestone/1",
      "id: QUI-M-ALPHA",
      "version: alpha",
      "kind: capacity",
      `repo: ${name}`,
      "scope: repo",
      "title: Sample Alpha",
      "objective: Verify release bundle generation.",
      "depends_on: []",
      "in_scope:",
      "  - Pack release bundle",
      "out_of_scope:",
      "  - Publish off main",
      "exit_criteria:",
      "  - id: EC-1",
      "    statement: Bundle builds cleanly",
      "    metric: bundle_ok",
      "    threshold: \"== 1\"",
      "    proof: dry-run test",
      "nfr_tradeoffs:",
      "  improves:",
      "    - Reproducible releases",
      "  degrades:",
      "    - None",
      "  mitigation: Automated checksums",
      "specs:",
      "  - QUI-S-001",
      "status: active",
      "related: []",
      "updated: \"2026-12-28\"",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(repo, "docs", "specs", "QUI-S-001.yaml"),
    [
      "schema_version: spec/1",
      "id: QUI-S-001",
      `repo: ${name}`,
      "app: core",
      "milestone: QUI-M-ALPHA",
      "title: Sample Spec",
      "why: Test release summary.",
      "delivery: draft",
      "risk_class: low",
      "owner_only: false",
      "depends_on: []",
      "in_scope:",
      "  - Generate notes",
      "out_of_scope:",
      "  - Live publishing",
      "anchors:",
      "  - path: src/index.ts",
      "    symbol: main",
      "    kind: function",
      "verify_layers:",
      "  - unit",
      "acs:",
      "  - id: AC-1",
      "    layer: unit",
      "    statement: Passes test",
      "    oracle: exit 0",
      "    recipe: bun test",
      "    threshold: \"100%\"",
      "tasks:",
      "  - QUI-T-001-01",
      "updated: \"2026-12-28\"",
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
      `repo: ${name}`,
      "title: Sample Task",
      "objective: Verify task listing.",
      "executor_hint: local",
      "acs:",
      "  - AC-1",
      "anchors:",
      "  - path: src/index.ts",
      "    symbol: main",
      "    kind: function",
      "touch:",
      "  - src/index.ts",
      "tests_frozen: []",
      "verify_commands:",
      "  - bun test",
      "done_when: Green.",
      "max_diff_lines: 50",
      "updated: \"2026-12-28\"",
    ].join("\n"),
    "utf8",
  );
  Bun.spawnSync(["git", "-C", repo, "init", "-b", branch]);
  Bun.spawnSync(["git", "-C", repo, "config", "user.email", "ci@example.org"]);
  Bun.spawnSync(["git", "-C", repo, "config", "user.name", "CI"]);
  Bun.spawnSync(["git", "-C", repo, "add", "."]);
  Bun.spawnSync(["git", "-C", repo, "commit", "-m", "feat: seed"]);
  return repo;
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("milestone_release", () => {
  test("maps all canonical milestone names to SemVer tags", () => {
    expect(mapMilestoneToTag("alpha")).toBe("v0.0.1-alpha");
    expect(mapMilestoneToTag("beta")).toBe("v0.0.2-beta");
    expect(mapMilestoneToTag("v0.1")).toBe("v0.1.0");
    expect(mapMilestoneToTag("v1.0")).toBe("v1.0.0");
    expect(() => mapMilestoneToTag("unknown")).toThrow();
  });

  test("builds dry-run release notes, bundle tar.gz, and SHA256SUMS", () => {
    const repo = createTempRepo();
    const res = buildMilestoneRelease({ repoPath: repo, milestone: "alpha" });
    expect(res.tag).toBe("v0.0.1-alpha");
    expect(existsSync(res.notesPath)).toBe(true);
    expect(existsSync(res.bundlePath)).toBe(true);
    expect(existsSync(res.checksumsPath)).toBe(true);
    const notes = readFileSync(res.notesPath, "utf8");
    expect(notes).toContain("QUI-S-001");
    expect(notes).toContain("QUI-T-001-01");
    const sums = readFileSync(res.checksumsPath, "utf8");
    expect(sums).toContain("RELEASE_NOTES.md");
    expect(sums).toContain("quilombo-v0.0.1-alpha-bundle.tar.gz");
  });

  test("refuses --publish when HEAD is not on main", () => {
    const repo = createTempRepo("quilombo", "feat/alpha");
    expect(() => buildMilestoneRelease({ repoPath: repo, milestone: "alpha", publish: true })).toThrow(/outside 'main'/);
  });
});
