/**
 * Summarize Evidence & Calibration GitOps outputs and evaluate 3-sigma
 * auto-merge eligibility per ADR-007.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface ControlBandMetric {
  metric: string;
  tier: string;
  action?: string;
  incident_to_eval_required?: boolean;
  z_score?: number | null;
}

export interface BaselinesPayload {
  generated_at?: string;
  north_star?: {
    total_records?: number;
    verified_changes?: number;
    failed_records?: number;
    total_usd?: number | null;
    defect_recurrence_rate?: number | null;
  };
  control_bands?: {
    incident_to_eval_required?: boolean;
    metrics?: ControlBandMetric[];
  };
}

export interface RuleScoresPayload {
  rules?: unknown[];
  total_events?: number;
}

export interface JudgeEvalPayload {
  rubric_id?: string;
  verdict?: string;
  cases?: number;
}

export interface SummaryInput {
  baselines: BaselinesPayload;
  ruleScores?: RuleScoresPayload | null;
  judgeEval?: JudgeEvalPayload | null;
  warningCount: number;
  dryRun: boolean;
  targetRepo: string;
}

export interface GitOpsSummary {
  target_repo: string;
  dry_run: boolean;
  warning_count: number;
  three_sigma_breaches: string[];
  auto_merge_eligible: boolean;
  labels: string[];
  markdown: string;
}

/** Compute deterministic auto-merge eligibility and Markdown summary. */
export function summarizeEvidenceGitOps(input: SummaryInput): GitOpsSummary {
  const metrics = input.baselines.control_bands?.metrics ?? [];
  const breaches = metrics
    .filter((m) => m.tier === "3sigma" || m.incident_to_eval_required === true)
    .map((m) => m.metric);
  if (input.baselines.control_bands?.incident_to_eval_required === true && breaches.length === 0) {
    breaches.push("control_bands_flag");
  }
  const autoMergeEligible = breaches.length === 0 && input.warningCount === 0;
  const labels = autoMergeEligible
    ? ["gitops:evidence", "auto-merge-eligible"]
    : ["gitops:evidence", "needs-human-review"];
  const ns = input.baselines.north_star ?? {};
  const lines = [
    `## Evidence & Calibration GitOps Summary (\`${input.targetRepo}\`)`,
    "",
    `- **Mode:** \`${input.dryRun ? "dry-run (0 PRs opened)" : "live"}\``,
    `- **3-sigma breaches:** \`${breaches.length === 0 ? "none" : breaches.join(", ")}\``,
    `- **Warnings:** \`${input.warningCount}\``,
    `- **Auto-merge eligible:** \`${autoMergeEligible}\``,
    `- **Labels:** ${labels.map((l) => `\`${l}\``).join(", ")}`,
    "",
    "### Telemetry Snapshot",
    `- **run_record/1:** total=\`${ns.total_records ?? 0}\`, pass=\`${ns.verified_changes ?? 0}\`, fail=\`${ns.failed_records ?? 0}\`, usd=\`${ns.total_usd === null ? "missing" : (ns.total_usd ?? 0)}\``,
    `- **rule_scores/1:** rules=\`${input.ruleScores?.rules?.length ?? 0}\`, events=\`${input.ruleScores?.total_events ?? 0}\``,
    `- **judge_eval/1:** rubric=\`${input.judgeEval?.rubric_id ?? "none"}\`, verdict=\`${input.judgeEval?.verdict ?? "N/A"}\`, cases=\`${input.judgeEval?.cases ?? 0}\``,
    "",
    "## Decisions",
    "- Opened by the Evidence GitOps workflow: only sanitized baselines and rule scores are refreshed.",
  ];
  return {
    target_repo: input.targetRepo,
    dry_run: input.dryRun,
    warning_count: input.warningCount,
    three_sigma_breaches: breaches,
    auto_merge_eligible: autoMergeEligible,
    labels,
    markdown: `${lines.join("\n")}\n`,
  };
}

function readJsonOptional<T>(path?: string): T | null {
  if (!path || !existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function getFlag(argv: string[], key: string): string | undefined {
  const idx = argv.indexOf(key);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

function main(argv: string[]): number {
  const baselinesPath = getFlag(argv, "--baselines");
  if (!baselinesPath || !existsSync(baselinesPath)) {
    console.error(
      "usage: evidence_gitops_summary.ts --baselines <json> [--rule-scores <json>] [--judge-eval <json>] [--warnings <n>] [--dry-run] [--target-repo <owner/name>] [--out-md <path>] [--out-json <path>]",
    );
    return 2;
  }
  const summary = summarizeEvidenceGitOps({
    baselines: JSON.parse(readFileSync(baselinesPath, "utf8")) as BaselinesPayload,
    ruleScores: readJsonOptional<RuleScoresPayload>(getFlag(argv, "--rule-scores")),
    judgeEval: readJsonOptional<JudgeEvalPayload>(getFlag(argv, "--judge-eval")),
    warningCount: Number(getFlag(argv, "--warnings") ?? "0"),
    dryRun: argv.includes("--dry-run"),
    targetRepo: getFlag(argv, "--target-repo") ?? "Xbuka/lago",
  });
  const outMd = getFlag(argv, "--out-md");
  const outJson = getFlag(argv, "--out-json");
  if (outMd) {
    mkdirSync(dirname(outMd), { recursive: true });
    writeFileSync(outMd, summary.markdown, "utf8");
  }
  if (outJson) {
    mkdirSync(dirname(outJson), { recursive: true });
    writeFileSync(outJson, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  }
  process.stdout.write(summary.markdown);
  return 0;
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)));
}
