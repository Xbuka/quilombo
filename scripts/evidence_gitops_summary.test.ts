import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { summarizeEvidenceGitOps } from "./evidence_gitops_summary";
import { decisionsFrom } from "./pr_artifacts_auto";

const REPO_ROOT = join(import.meta.dir, "..");

describe("evidence_gitops_summary", () => {
  test("marks run auto-merge-eligible when zero 3-sigma breaches and zero warnings", () => {
    const res = summarizeEvidenceGitOps({
      baselines: {
        north_star: { total_records: 31, verified_changes: 31, failed_records: 0, total_usd: 0 },
        control_bands: {
          incident_to_eval_required: false,
          metrics: [{ metric: "ci_test_failure_rate", tier: "within_band" }],
        },
      },
      ruleScores: { rules: [{ id: "R1" }], total_events: 4 },
      judgeEval: { rubric_id: "artifact_discipline", verdict: "PASS", cases: 6 },
      warningCount: 0,
      dryRun: true,
      targetRepo: "Xbuka/lago",
    });
    expect(res.auto_merge_eligible).toBe(true);
    expect(res.labels).toEqual(["gitops:evidence", "auto-merge-eligible"]);
    expect(res.markdown).toContain("dry-run (0 PRs opened)");
    // pr-artifacts copies this section into the Decisions artifact.
    expect(decisionsFrom(res.markdown)).toContain("Evidence GitOps workflow");
  });

  test("shows an unmeasured total USD as missing, never zero", () => {
    const res = summarizeEvidenceGitOps({
      baselines: { north_star: { total_records: 2, verified_changes: 2, total_usd: null } },
      warningCount: 0,
      dryRun: true,
      targetRepo: "Xbuka/lago",
    });
    expect(res.markdown).toContain("usd=`missing`");
  });

  test("forces needs-human-review on 3-sigma breach or non-zero warnings", () => {
    const breach = summarizeEvidenceGitOps({
      baselines: {
        control_bands: {
          incident_to_eval_required: true,
          metrics: [{ metric: "defect_recurrence_rate", tier: "3sigma", incident_to_eval_required: true }],
        },
      },
      warningCount: 0,
      dryRun: false,
      targetRepo: "Xbuka/lago",
    });
    expect(breach.auto_merge_eligible).toBe(false);
    expect(breach.three_sigma_breaches).toEqual(["defect_recurrence_rate"]);
    expect(breach.labels).toEqual(["gitops:evidence", "needs-human-review"]);

    const warned = summarizeEvidenceGitOps({
      baselines: { control_bands: { incident_to_eval_required: false, metrics: [] } },
      warningCount: 1,
      dryRun: false,
      targetRepo: "Xbuka/lago",
    });
    expect(warned.auto_merge_eligible).toBe(false);
    expect(warned.labels).toEqual(["gitops:evidence", "needs-human-review"]);
  });
});

describe("workflow supply-chain and composite action contracts", () => {
  test("every external uses: ref is pinned to a 40-char SHA and zero ref: main remain", () => {
    const files: string[] = [];
    const wfDir = join(REPO_ROOT, ".github/workflows");
    for (const f of readdirSync(wfDir)) {
      if (f.endsWith(".yml") || f.endsWith(".yaml")) files.push(join(wfDir, f));
    }
    const actionFile = join(REPO_ROOT, ".github/actions/emit-run-record/action.yml");
    if (existsSync(actionFile)) files.push(actionFile);

    for (const file of files) {
      const text = readFileSync(file, "utf8");
      expect(text.split("\n").length).toBeLessThanOrEqual(750);
      expect(text).not.toMatch(/ref:\s*main\b/);
      for (const match of text.matchAll(/\buses:\s*([^\s#]+)/g)) {
        const ref = match[1];
        if (ref.startsWith("./")) continue;
        expect(ref).toMatch(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*@[0-9a-f]{40}$/);
      }
    }
  });

  test("emit-run-record composite action parses cleanly", () => {
    const actionFile = join(REPO_ROOT, ".github/actions/emit-run-record/action.yml");
    const parsed = Bun.YAML.parse(readFileSync(actionFile, "utf8")) as {
      runs?: { using?: string; steps?: unknown[] };
    };
    expect(parsed.runs?.using).toBe("composite");
    expect(Array.isArray(parsed.runs?.steps)).toBe(true);
  });
});
