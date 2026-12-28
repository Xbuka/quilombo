import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertNoBronzeLeak, scanDirectoryForBronzeLeaks } from "./evidence_guard";

describe("evidence_guard Bronze & privacy isolation", () => {
  test("accepts sanitized allowlisted GitOps outputs", () => {
    const res = assertNoBronzeLeak([
      { path: "docs/baselines/baselines.json", content: '{"total_records": 31}' },
      { path: "docs/baselines/baselines.md", content: "# Baselines\n" },
      { path: "policies/rule_scores.json", content: '{"schema_version":"rule_scores/1"}' },
      { path: "STATUS.md", content: "# Status\n" },
    ]);
    expect(res.ok).toBe(true);
    expect(res.checked).toBe(4);
    expect(res.violations).toEqual([]);
  });

  test("rejects disallowed paths, traversal, and Bronze session files", () => {
    const bad = assertNoBronzeLeak([
      { path: "src/app.ts", content: "export const x = 1;" },
      { path: "../outside.json", content: "{}" },
      { path: "docs/baselines/opencode.db", content: "" },
      { path: ["docs", "baselines", "sessions", "raw.jsonl"].join("/"), content: "{}" },
      { path: "docs/evidence/feedback_ledger.jsonl", content: "{}" },
      { path: "docs/evidence/summary.md", content: "source: " + [".claude", "projects"].join("/") },
    ]);
    expect(bad.ok).toBe(false);
    const rules = bad.violations.map((v) => v.rule);
    expect(rules).toContain("disallowed_path");
    expect(rules).toContain("path_traversal");
    expect(rules).toContain("bronze_marker");
  });

  test("rejects local home paths and synthetic secret prefixes", () => {
    const fakeHome = ["", "Users", "example", "project"].join("/");
    const fakeGh = ["ghp", "A".repeat(24)].join("_");
    const fakeGoogle = ["AI", "za", "B".repeat(24)].join("");
    const res = assertNoBronzeLeak([
      { path: "docs/baselines/baselines.md", content: `path=${fakeHome}` },
      { path: "docs/baselines/baselines.json", content: `{"k":"${fakeGh}"}` },
      { path: "docs/evidence/note.md", content: fakeGoogle },
    ]);
    expect(res.ok).toBe(false);
    expect(res.violations.some((v) => v.rule === "home_path")).toBe(true);
    expect(res.violations.filter((v) => v.rule === "secret_token").length).toBe(2);
  });

  test("scanDirectoryForBronzeLeaks scans nested files and fails on violations", () => {
    const dir = mkdtempSync(join(tmpdir(), "ev-guard-"));
    try {
      mkdirSync(join(dir, "docs/baselines"), { recursive: true });
      writeFileSync(join(dir, "docs/baselines/baselines.md"), "# Clean\n");
      expect(scanDirectoryForBronzeLeaks(dir).ok).toBe(true);

      mkdirSync(join(dir, "docs/evidence"), { recursive: true });
      writeFileSync(join(dir, "docs/evidence/bad.md"), ["", "home", "alice", ".gemini"].join("/"));
      const failed = scanDirectoryForBronzeLeaks(dir);
      expect(failed.ok).toBe(false);
      expect(failed.violations.length).toBeGreaterThanOrEqual(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
