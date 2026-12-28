/**
 * Fold GitHub Copilot Code Review output into the existing Option A `Review` PR Artifact
 * under `### External Review: GitHub Copilot` (never creates a 6th artifact tab; see LAG-ADR-002).
 *
 *   bun scripts/copilot_review_artifact.ts --repo <owner/name> --pr <n> --sha <sha> [--review-id <id>] [--reviewer <login>]
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, ghApi, publish, type Api, type Sleep } from "./pr_artifacts";

export const COPILOT_REVIEWER_LOGIN = "copilot-pull-request-reviewer[bot]";
export const COPILOT_SECTION_HEADING = "### External Review: GitHub Copilot";

export interface CopilotReviewComment {
  path: string;
  body: string;
}

export interface CopilotReviewInput {
  pr: number;
  reviewer: string;
  state: string;
  submittedAt: string;
  body: string;
  comments: CopilotReviewComment[];
}

function sanitizeHomePaths(text: string): string {
  return text.replace(/\/(?:Users|home)\/[A-Za-z][\w.-]*/g, "<home>");
}

function formatCopilotSection(input: CopilotReviewInput): string {
  const lines: string[] = [
    COPILOT_SECTION_HEADING,
    "",
    `- **Reviewer:** \`${input.reviewer}\``,
    `- **State:** \`${input.state}\``,
    `- **Submitted:** \`${input.submittedAt}\``,
    "",
  ];
  const summary = sanitizeHomePaths(input.body.trim());
  if (summary) {
    lines.push(summary, "");
  }
  if (input.comments.length === 0) {
    lines.push("_No inline comments recorded._");
  } else {
    lines.push("**Comments:**", "");
    for (const c of input.comments) {
      const cleaned = sanitizeHomePaths(c.body.trim()).replace(/\r?\n+/g, " ");
      lines.push(`- \`${c.path}\`: ${cleaned}`);
    }
  }
  return lines.join("\n").trimEnd();
}

/**
 * Idempotently fold a Copilot Code Review into an existing `Review` artifact body.
 * Replaces any prior `### External Review: GitHub Copilot` section up to the next
 * `## ` or `### ` heading (or EOF) so repeat reviews never duplicate content.
 */
export function foldCopilotReview(
  existingMarkdown: string | null | undefined,
  input: CopilotReviewInput,
): string {
  const section = formatCopilotSection(input);
  const base = (existingMarkdown ?? "").trim();
  if (!base) {
    return `# Review — PR #${input.pr}\n\n${section}\n`;
  }
  const headingIdx = base.indexOf(COPILOT_SECTION_HEADING);
  if (headingIdx === -1) {
    return `${base}\n\n${section}\n`;
  }
  const afterHeading = headingIdx + COPILOT_SECTION_HEADING.length;
  const rest = base.slice(afterHeading);
  const nextHeadingRel = rest.search(/\r?\n#{2,3}\s+/);
  const before = base.slice(0, headingIdx).trimEnd();
  const tail = nextHeadingRel === -1 ? "" : rest.slice(nextHeadingRel + 1).trimStart();
  if (tail) {
    return `${before}\n\n${section}\n\n${tail}\n`;
  }
  return `${before}\n\n${section}\n`;
}

export interface CaptureOptions {
  repo: string;
  pr: number;
  sha: string;
  reviewId?: number;
  reviewer?: string;
  root?: string;
  scanLeaks?: (root: string, file: string) => string[];
}

interface ReviewItem {
  id: number;
  user?: { login?: string };
  state?: string;
  body?: string;
  submitted_at?: string;
}

interface ReviewCommentItem {
  path?: string;
  body?: string;
}

interface ArtifactItem {
  name?: string;
  body?: string;
}

export async function captureCopilotReview(
  api: Api,
  sleep: Sleep,
  opts: CaptureOptions,
): Promise<{ skipped: boolean; reason?: string; artifact?: Record<string, unknown> }> {
  if (opts.reviewer && opts.reviewer !== COPILOT_REVIEWER_LOGIN) {
    return { skipped: true, reason: `ignoring non-Copilot reviewer ${opts.reviewer}` };
  }

  const reviewsResp = await call(api, sleep, "GET", `repos/${opts.repo}/pulls/${opts.pr}/reviews?per_page=100`);
  const reviews = Array.isArray(reviewsResp.json) ? (reviewsResp.json as ReviewItem[]) : [];
  const matching = reviews.filter((r) => r.user?.login === COPILOT_REVIEWER_LOGIN);
  const target = opts.reviewId
    ? matching.find((r) => r.id === opts.reviewId)
    : matching[matching.length - 1];
  if (!target) {
    return { skipped: true, reason: "no Copilot review found on PR" };
  }

  const commentsResp = await call(
    api,
    sleep,
    "GET",
    `repos/${opts.repo}/pulls/${opts.pr}/reviews/${target.id}/comments?per_page=100`,
  );
  const rawComments = Array.isArray(commentsResp.json) ? (commentsResp.json as ReviewCommentItem[]) : [];
  const comments: CopilotReviewComment[] = rawComments
    .filter((c) => typeof c.path === "string" && typeof c.body === "string")
    .map((c) => ({ path: c.path!, body: c.body! }));

  const artifactsResp = await call(api, sleep, "GET", `repos/${opts.repo}/pulls/${opts.pr}/artifacts`);
  const artifacts = Array.isArray(artifactsResp.json) ? (artifactsResp.json as ArtifactItem[]) : [];
  const existing = artifacts.find((a) => a.name === "Review")?.body ?? null;

  const folded = foldCopilotReview(existing, {
    pr: opts.pr,
    reviewer: COPILOT_REVIEWER_LOGIN,
    state: target.state ?? "COMMENTED",
    submittedAt: target.submitted_at ?? "unknown",
    body: target.body ?? "",
    comments,
  });

  const dir = mkdtempSync(join(tmpdir(), "boiuna-copilot-review-"));
  const file = join(dir, "review.md");
  try {
    writeFileSync(file, folded, "utf8");
    const artifact = await publish(api, sleep, {
      repo: opts.repo,
      pr: opts.pr,
      sha: opts.sha,
      name: "Review",
      file,
      root: opts.root,
      scanLeaks: opts.scanLeaks,
    });
    return { skipped: false, artifact };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function parseArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : undefined;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const repo = parseArg(args, "--repo") ?? "";
  const pr = Number(parseArg(args, "--pr") ?? "0");
  const sha = parseArg(args, "--sha") ?? "";
  const reviewIdRaw = parseArg(args, "--review-id");
  const reviewer = parseArg(args, "--reviewer");
  const sleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  if (!repo || !Number.isInteger(pr) || pr <= 0 || !sha) {
    console.error("usage: copilot_review_artifact.ts --repo <owner/name> --pr <n> --sha <sha> [--review-id <id>] [--reviewer <login>]");
    process.exit(2);
  }
  const result = await captureCopilotReview(ghApi, sleep, {
    repo,
    pr,
    sha,
    reviewId: reviewIdRaw ? Number(reviewIdRaw) : undefined,
    reviewer,
  });
  console.log(`BOIUNA_COPILOT_REVIEW ${JSON.stringify(result)}`);
}
