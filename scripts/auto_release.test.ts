import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findPendingReleases, runAutoRelease } from "./auto_release";

const tempDirs: string[] = [];

function writeMilestone(repo: string, version: string, id: string, status: string): void {
  writeFileSync(
    join(repo, "docs", "milestones", `${version}.yaml`),
    [
      "schema_version: milestone/1",
      `id: ${id}`,
      `version: ${version}`,
      "kind: capacity",
      "repo: quilombo",
      "scope: repo",
      `title: Sample ${version}`,
      "objective: Test auto release detection.",
      "depends_on: []",
      "in_scope:",
      "  - Detect completed milestones",
      "out_of_scope:",
      "  - Tag active milestones",
      "exit_criteria:",
      "  - id: EC-1",
      "    statement: Auto release works",
      "    metric: ok",
      '    threshold: "== 1"',
      "    proof: bun test",
      "nfr_tradeoffs:",
      "  improves:",
      "    - Zero manual tagging",
      "  degrades:",
      "    - None",
      "  mitigation: Guarded by main-only check",
      "specs: []",
      `status: ${status}`,
      "related: []",
      'updated: "2026-12-28"',
    ].join("\n"),
    "utf8",
  );
}

function makeTempRepo(branch = "feat/alpha"): string {
  const root = mkdtempSync(join(tmpdir(), "boiuna-auto-"));
  tempDirs.push(root);
  const repo = join(root, "quilombo");
  mkdirSync(join(repo, "docs", "milestones"), { recursive: true });
  writeMilestone(repo, "alpha", "QUI-M-ALPHA", "done");
  writeMilestone(repo, "beta", "QUI-M-BETA", "active");
  writeMilestone(repo, "v0.1", "QUI-M-V0.1", "planned");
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

describe("auto_release", () => {
  test("selects only done milestones without existing SemVer tag", () => {
    const repo = makeTempRepo();
    const pending = findPendingReleases(repo, new Set());
    expect(pending.map((p) => p.tag)).toEqual(["v0.0.1-alpha"]);
    expect(findPendingReleases(repo, new Set(["v0.0.1-alpha"]))).toEqual([]);
  });

  test("builds dry-run bundle for done untagged milestone", () => {
    const repo = makeTempRepo();
    const results = runAutoRelease(repo, false);
    expect(results.length).toBe(1);
    expect(results[0].tag).toBe("v0.0.1-alpha");
    expect(existsSync(results[0].bundlePath)).toBe(true);
    expect(existsSync(results[0].checksumsPath)).toBe(true);
  });

  test("refuses --publish off main fail-closed", () => {
    const repo = makeTempRepo("feat/alpha");
    expect(() => runAutoRelease(repo, true)).toThrow(/outside 'main'/);
  });
});
