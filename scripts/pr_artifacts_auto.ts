/**
 * Publish from CI the Option A PR Artifacts that can be derived without judgement.
 *
 *   bun scripts/pr_artifacts_auto.ts --repo <owner/name> --pr <n> --repo-dir <head checkout> [--brain <path>]
 *
 *   Contract   rendered from the YAML contracts of the milestone the PR touches or names
 *   Proof      the check runs and commit statuses of the HEAD SHA, only when all of them passed
 *   Review     copy of the latest trusted rubric review comment for HEAD, followed by the
 *              proposal judge's verdict for HEAD when there is one. A verdict alone is marked
 *              judge-only, which `pr-artifacts` does not count as the Review
 *   Decisions  copy of the "Key Decisions" text of the PR body, once that review exists
 *
 * `--review-only` writes Review and Decisions alone, without waiting for checks.
 *
 * CI never writes a verdict of its own, never replaces an artifact published by someone else
 * for the same commit, and leaves the status red when a source is missing.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, ghApi, publish, type Api, type LeakScanner, type Sleep } from "./pr_artifacts";
import { hasWrite, JUDGE_ONLY, trustedReviews } from "./pr_artifacts_check";
import { renderContractMarkdown } from "./render_pr_artifacts";

export const MARKER = "<!-- pr-artifacts:ci -->";
// `auto-review` is the reviewer's verdict: the gate reads it as the Review, not as part of the Proof.
export const SELF_CHECKS = ["pr-artifacts", "pr-artifacts-publish", "auto-review"];
const PASSED = new Set(["success", "skipped", "neutral"]);

export interface Check {
  name: string;
  state: "pending" | "passed" | "failed";
  conclusion: string;
}

export interface IssueComment {
  body: string | null;
  user?: { login?: string };
}

export interface ExistingArtifact {
  name: string;
  body?: string | null;
  commit_oid: string | null;
}

/** True when CI may write `name`: nothing is there for this commit, or CI wrote what is there. */
export function mayWrite(artifacts: ExistingArtifact[], name: string, sha: string | null): boolean {
  return artifacts
    .filter((a) => a.name === name && (sha === null || a.commit_oid === sha))
    .every((a) => (a.body ?? "").startsWith(MARKER));
}

export function renderProof(sha: string, checks: Check[]): string {
  const rows = [...checks]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => `| ${c.name.replace(/\|/g, "\\|")} | ${c.conclusion} |`);
  return [
    MARKER,
    `# Proof at ${sha}`,
    "",
    "Recorded by CI from the check runs and commit statuses of this commit. It does not cover",
    "anything run outside CI (local, Mac or GPU runs, manual checks, run records).",
    "",
    "| Check | Result |",
    "| --- | --- |",
    ...rows,
    "",
  ].join("\n");
}

const JUDGE_MARKER = "<!-- proposal-judge -->";
const JUDGE_AUTHOR = "github-actions[bot]";

/**
 * The proposal judge's verdict for `head`, as its workflow posted it. The footer must start a
 * line: model text is flattened into table cells and list items, so it cannot fake it.
 */
export function judgeVerdict(head: string, comments: IssueComment[]): string | null {
  const footer = new RegExp(`^Head \`${head}\`\\. \\[Run\\]`, "m");
  const found = comments
    .filter((c) => c.user?.login === JUDGE_AUTHOR)
    .filter((c) => (c.body ?? "").startsWith(JUDGE_MARKER) && footer.test(c.body ?? ""))
    .at(-1)?.body;
  return found ? found.slice(JUDGE_MARKER.length).trim() : null;
}

/** The latest rubric review of `head` written by someone who can push. */
export async function trustedReview(
  head: string,
  comments: IssueComment[],
  canPush: (login: string) => Promise<boolean>,
  author?: string,
): Promise<string | null> {
  return (await trustedReviews(head, comments, canPush, author)).at(-1)?.body ?? null;
}

export async function hasPush(api: Api, sleep: Sleep, repo: string, login: string): Promise<boolean> {
  try {
    const res = await call(api, sleep, "GET", `repos/${repo}/collaborators/${login}/permission`);
    return hasWrite((res.json as { permission?: string }).permission);
  } catch {
    return false;
  }
}

/** The "Key Decisions" bullet of the PR template, or a `## Decisions` section. */
export function decisionsFrom(body: string | null): string | null {
  const text = (body ?? "").replace(/<!--[\s\S]*?-->/g, "").replace(/\r/g, "");
  const match =
    /^[-*]\s*\*\*Key Decisions:\*\*([\s\S]*?)(?=\n[-*]\s*\*\*|\n#|(?![\s\S]))/im.exec(text) ??
    /^#{2,3}\s*(?:Key )?Decisions[^\n]*\n([\s\S]*?)(?=\n#{1,3}\s|(?![\s\S]))/im.exec(text);
  const found = match?.[1].trim() ?? "";
  return found === "" || /^<[^>]*>$/.test(found) ? null : found;
}

const PRESET = /^## Decisions\n+(- Opened by Renovate under the shared rules[^\n]*)$/m;

/** A Renovate body quotes release notes: only the section the shared preset writes counts. */
export function presetDecisions(body: string | null): string | null {
  const own = (body ?? "").replace(/\r/g, "").split(/^### Release Notes$/m)[0];
  return PRESET.exec(own)?.[1] ?? null;
}

/** File stem of the milestone marked active, for a PR that names none. */
export function activeMilestone(repoDir: string): string | null {
  const dir = join(repoDir, "docs", "milestones");
  if (!existsSync(dir)) return null;
  const file = readdirSync(dir)
    .filter((f) => f.endsWith(".yaml"))
    .sort()
    .find((f) => (Bun.YAML.parse(readFileSync(join(dir, f), "utf8")) as { status?: string } | null)?.status === "active");
  return file?.slice(0, -".yaml".length) ?? null;
}

/** Milestone file stem: from the changed contracts first, then from an ID written in the PR body. */
export function milestoneFor(repoDir: string, files: string[], body: string | null): string | null {
  const dir = join(repoDir, "docs", "milestones");
  if (!existsSync(dir)) return null;
  const stems = new Map<string, string>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".yaml"))) {
    const doc = Bun.YAML.parse(readFileSync(join(dir, file), "utf8")) as { id?: string } | null;
    if (doc?.id) stems.set(doc.id, file.slice(0, -".yaml".length));
  }
  for (const pattern of [/^docs\/tasks\/.*\.yaml$/, /^docs\/specs\/.*\.yaml$/]) {
    for (const file of files.filter((f) => pattern.test(f) && existsSync(join(repoDir, f)))) {
      const doc = Bun.YAML.parse(readFileSync(join(repoDir, file), "utf8")) as { milestone?: string } | null;
      const stem = stems.get(doc?.milestone ?? "");
      if (stem) return stem;
    }
  }
  for (const id of (body ?? "").match(/\b[A-Z]{3}-M-[A-Z0-9.]*[A-Z0-9]/g) ?? []) {
    const stem = stems.get(id);
    if (stem) return stem;
  }
  return null;
}

async function pages<T>(api: Api, sleep: Sleep, path: string, key?: string): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; page <= 30; page++) {
    const sep = path.includes("?") ? "&" : "?";
    const res = await call(api, sleep, "GET", `${path}${sep}per_page=100&page=${page}`);
    const batch = (key ? (res.json as Record<string, unknown>)[key] : res.json) as T[];
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

export async function readChecks(api: Api, sleep: Sleep, repo: string, sha: string): Promise<Check[]> {
  const runs = await pages<{ name: string; status: string; conclusion: string | null }>(
    api, sleep, `repos/${repo}/commits/${sha}/check-runs`, "check_runs",
  );
  const statuses = await pages<{ context: string; state: string }>(api, sleep, `repos/${repo}/commits/${sha}/status`, "statuses");
  const checks: Check[] = [
    ...runs.map((r): Check => ({
      name: r.name,
      state: r.status !== "completed" ? "pending" : PASSED.has(r.conclusion ?? "") ? "passed" : "failed",
      conclusion: r.conclusion ?? r.status,
    })),
    ...statuses.map((s): Check => ({
      name: s.context,
      state: s.state === "pending" ? "pending" : s.state === "success" ? "passed" : "failed",
      conclusion: s.state,
    })),
  ];
  return checks.filter((c) => !SELF_CHECKS.includes(c.name));
}

/** Poll until two reads in a row show the same finished set, so late jobs are not missed. */
export async function settledChecks(
  read: () => Promise<Check[]>,
  sleep: Sleep,
  attempts = 80,
  intervalMs = 15000,
): Promise<Check[]> {
  let previous = "";
  let checks: Check[] = [];
  for (let i = 0; i < attempts; i++) {
    await sleep(intervalMs);
    checks = await read();
    const names = checks.map((c) => c.name).sort().join("\n");
    const done = checks.length > 0 && checks.every((c) => c.state !== "pending");
    if (done && names === previous) return checks;
    previous = done ? names : "";
  }
  return checks;
}

export interface AutoOptions {
  repo: string;
  pr: number;
  repoDir: string;
  brain?: string;
  reviewOnly?: boolean;
  scanLeaks?: LeakScanner;
}

export async function run(api: Api, sleep: Sleep, opts: AutoOptions): Promise<Record<string, string>> {
  const { repo, pr } = opts;
  const info = (await call(api, sleep, "GET", `repos/${repo}/pulls/${pr}`)).json as {
    body: string | null;
    head: { sha: string; ref?: string; repo: { full_name: string } | null };
    user?: { login?: string } | null;
  };
  if (info.head.repo?.full_name.toLowerCase() !== repo.toLowerCase()) return { skipped: "fork" };
  const sha = info.head.sha;
  const existing = await pages<ExistingArtifact>(api, sleep, `repos/${repo}/pulls/${pr}/artifacts?commit_oid=all`);
  const report: Record<string, string> = {};
  const dir = mkdtempSync(join(tmpdir(), "boiuna-auto-"));
  const put = async (name: string, markdown: string) => {
    const file = join(dir, `${name}.md`);
    writeFileSync(file, markdown, "utf8");
    try {
      await publish(api, sleep, { repo, pr, sha: name === "Contract" ? null : sha, name, file, scanLeaks: opts.scanLeaks });
      report[name] = "published";
    } catch (err) {
      report[name] = `failed: ${(err as Error).message}`;
    }
  };

  try {
    if (!opts.reviewOnly) {
      const files = (await pages<{ filename: string }>(api, sleep, `repos/${repo}/pulls/${pr}/files`)).map((f) => f.filename);
      if (!mayWrite(existing, "Contract", null)) report.Contract = "kept";
      else {
        // A broken milestone file in the PR fails the Contract alone, not the other artifacts.
        try {
          let source = opts.repoDir;
          let milestone = milestoneFor(source, files, info.body) ?? activeMilestone(source);
          if (!milestone && opts.brain) {
            source = opts.brain;
            milestone = milestoneFor(source, files, info.body) ?? activeMilestone(source);
          }
          if (!milestone) report.Contract = "no milestone found";
          else {
            const body = renderContractMarkdown({ repoPath: source, milestone, brainPath: opts.brain });
            await put("Contract", `${MARKER}\n${body}`);
          }
        } catch (err) {
          report.Contract = `failed: ${(err as Error).message}`;
        }
      }

      if (!mayWrite(existing, "Proof", sha)) report.Proof = "kept";
      else {
        const checks = await settledChecks(() => readChecks(api, sleep, repo, sha), sleep);
        const bad = checks.filter((c) => c.state !== "passed");
        if (checks.length === 0) report.Proof = "not written: no checks on this commit";
        else if (bad.length > 0) report.Proof = `not written: ${bad.map((c) => `${c.name} ${c.conclusion}`).join(", ")}`;
        else await put("Proof", renderProof(sha, checks));
      }
    }

    // Read again: a review may arrive while the checks were running.
    const comments = await pages<IssueComment>(api, sleep, `repos/${repo}/issues/${pr}/comments`);
    const review = await trustedReview(sha, comments, (login) => hasPush(api, sleep, repo, login), info.user?.login);
    const verdict = judgeVerdict(sha, comments);
    if (review || verdict) {
      if (!mayWrite(existing, "Review", sha)) report.Review = "kept";
      else {
        const judgeOnly = `${MARKER}\n${JUDGE_ONLY}\n# Review at ${sha}\n\nNo rubric review of this commit yet.\n\n${verdict}\n`;
        await put("Review", review ? `${MARKER}\n${[review, verdict].filter(Boolean).join("\n\n")}\n` : judgeOnly);
        // The verdict is model text: when it gets the file refused, it must not take the review with it.
        if (verdict && report.Review.startsWith("failed: refused")) {
          const reason = report.Review.replace(/^failed: /, "");
          if (review) await put("Review", `${MARKER}\n${review}\n`);
          else report.Review = `not written: ${reason}`;
          report.Judge = `not written: ${reason}`;
        }
      }
    }
    if (review) {
      const decisions = info.head.ref?.startsWith("renovate/") ? presetDecisions(info.body) : decisionsFrom(info.body);
      if (!mayWrite(existing, "Decisions", sha)) report.Decisions = "kept";
      else if (!decisions) report.Decisions = "not written: the PR body has no Key Decisions";
      else await put("Decisions", `${MARKER}\n# Decisions at ${sha}\n\nCopied from the PR description.\n\n${decisions}\n`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return report;
}

function flag(argv: string[], name: string): string | undefined {
  const idx = argv.indexOf(name);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const [repo, pr, repoDir] = ["--repo", "--pr", "--repo-dir"].map((f) => flag(argv, f));
  if (!repo || !pr || !/^\d+$/.test(pr) || !repoDir) {
    console.error("usage: pr_artifacts_auto.ts --repo <owner/name> --pr <n> --repo-dir <path> [--brain <path>]");
    process.exit(2);
  }
  const sleep: Sleep = (ms) => new Promise((done) => setTimeout(done, ms));
  const reviewOnly = argv.includes("--review-only");
  const report = await run(ghApi, sleep, { repo, pr: Number(pr), repoDir, brain: flag(argv, "--brain"), reviewOnly });
  console.log(`BOIUNA_PR_ARTIFACTS_AUTO ${JSON.stringify({ pr: Number(pr), report })}`);
  process.exit(Object.values(report).some((v) => v.startsWith("failed")) ? 1 : 0);
}
