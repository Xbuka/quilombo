/**
 * `pr-artifacts` commit status evaluator for Boiuna repositories (Option A).
 *
 *   bun scripts/pr_artifacts_check.ts --repo <owner/name> --pr <n> [--dry-run] [--fixture <dir>]
 *
 * Fail-closed rules (LAG-ADR-016):
 *   R1 Contract            every PR
 *   R2 Proof               every PR, pinned to HEAD SHA
 *   R3 Review, Decisions   every PR, pinned to HEAD SHA. The latest review of HEAD of each
 *                          trusted login other than the PR author must say `**Verdict: approve**`,
 *                          or `needs the owner`, which counts as R5
 *   R4 Bench A-B           label `bench` or `perf`, pinned to a commit of the PR
 *   R5 needs-owner         red until the owner's GitHub review approves HEAD
 *   R6 pause               `pause: true` in the lago intent keeps update PRs red
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface Pr {
  number: number;
  body: string | null;
  head: { sha: string; ref: string };
  labels: { name: string }[];
  user?: { login?: string } | null;
}
export interface PrReview {
  state: string;
  commit_id: string;
  user?: { login?: string } | null;
}
export interface Gate {
  ownerApproved?: boolean;
  paused?: boolean;
}
export interface Comment {
  body: string | null;
  user?: { login?: string } | null;
  performed_via_github_app?: unknown;
}
export interface Artifact {
  name: string;
  type: string;
  commit_oid: string | null;
  body?: string | null;
}
export interface Commit {
  sha: string;
  commit: { author: { name: string; email: string } | null; message: string };
}
export interface Result {
  state: "success" | "pending" | "failure";
  missing: string[];
  description: string;
}

export const CONTEXT = "pr-artifacts";
/** Marks a Review artifact that holds the proposal judge's verdict and no rubric review. */
export const JUDGE_ONLY = "<!-- pr-artifacts:judge-only -->";
const RUBRIC_HEADER = /^#{1,3}\s*Review:\s*rubric v\d+/m;
const REVIEWED_SHA = /Reviewed SHA `([0-9a-f]{7,40})`/;
// The first verdict line decides: finding text is indented, so it cannot start a line.
const VERDICT = /^\*\*Verdict: (approve|needs the owner|changes requested)\*\*\s*$/m;
export const REVIEWER = "boiuna-reviewer[bot]";
// The reviewer app keeps the rubric header for clean approvals, so older gates never count the rest.
const AUTO_COMMIT = /^<!-- auto-review -->\r?\n### Automated review[^\n]*\r?\nCommit `([0-9a-f]{40})`/;
/** Same logins as CODEOWNERS. */
export const OWNERS = ["EduardoShibukawa"];

/** A review of exactly this head: a rubric review, or a verdict of the reviewer app. */
export function reviewedHead(head: string, comments: Comment[]): boolean {
  return comments.some((c) => {
    const body = c.body ?? "";
    if (c.user?.login === REVIEWER && AUTO_COMMIT.exec(body)?.[1] === head && VERDICT.test(body)) return true;
    const sha = REVIEWED_SHA.exec(body)?.[1];
    return RUBRIC_HEADER.test(body) && sha !== undefined && head.startsWith(sha);
  });
}

const TRUSTED_BOTS = new Set([REVIEWER, "claude[bot]"]);

/**
 * The rubric reviews of `head` written by someone who can push. `author_association` is not
 * used: the workflow token sees a private organization member as an outsider.
 */
export async function trustedReviews<T extends Comment>(
  head: string,
  comments: T[],
  canPush: (login: string) => Promise<boolean>,
  author?: string,
): Promise<T[]> {
  const known = new Map<string, boolean>();
  const trusted: T[] = [];
  for (const c of comments.filter((c) => reviewedHead(head, [c]))) {
    const login = c.user?.login ?? "";
    if (author && login === author) continue;
    // Agents hold the owner's account: what an app posted in an owner's name is not their review.
    if (OWNERS.includes(login) && c.performed_via_github_app) continue;
    if (TRUSTED_BOTS.has(login)) trusted.push(c);
    else if (/^[\w-]+$/.test(login)) {
      if (!known.has(login)) known.set(login, await canPush(login));
      if (known.get(login)) trusted.push(c);
    }
  }
  return trusted;
}

export const hasWrite = (permission: unknown): boolean => permission === "admin" || permission === "write";

/** A dependency update, from Renovate or an agent: what `pause` stops. */
export function isUpdatePr(pr: Pr): boolean {
  return pr.head.ref.startsWith("renovate/") || pr.labels.some((l) => l.name === "dependencies");
}

export function pauses(intent: string): boolean {
  const front = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(intent)?.[1];
  // No readable frontmatter stops the run rather than lifting the pause.
  if (front === undefined) throw new Error("intent has no frontmatter");
  const pause = (Bun.YAML.parse(front) as { pause?: unknown } | null)?.pause ?? false;
  if (typeof pause !== "boolean") throw new Error("intent `pause` is not true or false");
  return pause;
}

/** True when an owner's latest decisive review approves exactly `head`. */
export function ownerApproved(head: string, reviews: PrReview[]): boolean {
  return OWNERS.some((owner) => {
    const last = reviews
      .filter((r) => r.user?.login === owner && ["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(r.state))
      .at(-1);
    return last?.state === "APPROVED" && last.commit_id === head;
  });
}

/** `comments` must already be the trusted ones (see `trustedReviews`). */
export function evaluate(pr: Pr, comments: Comment[], artifacts: Artifact[], commits: Commit[], gate: Gate = {}): Result {
  const head = pr.head.sha;
  const prShas = new Set(commits.map((c) => c.sha));
  // Only the second line counts, where CI writes it: a rubric review quoting the marker still counts.
  const judgeOnly = (a: Artifact) => a.name === "Review" && a.body?.split(/\r?\n/)[1] === JUDGE_ONLY;
  const named = (n: string) => artifacts.filter((a) => a.name === n && !judgeOnly(a));
  const pinnedTo = (n: string, ok: (sha: string) => boolean, type?: string) =>
    named(n).some((a) => a.commit_oid !== null && ok(a.commit_oid) && (!type || a.type === type));
  const red = (description: string, missing: string[] = []): Result => ({ state: "failure", missing, description });
  const absent = (missing: string[]) => red(`missing: ${missing.join(", ")}`, missing);

  if (gate.paused && isUpdatePr(pr)) return red("intent is paused: updates wait");
  const missing: string[] = [];
  if (named("Contract").length === 0) missing.push("Contract");
  if (!pinnedTo("Proof", (s) => s === head)) missing.push("Proof");

  // Each reviewer's latest review stands on its own: one approval never lifts another's objection.
  const latest = new Map(comments.filter((c) => reviewedHead(head, [c])).map((c) => [c.user?.login ?? "", c]));
  const verdicts = [...latest.values()].map((c) => VERDICT.exec(c.body ?? "")?.[1]);
  if (verdicts.length === 0) {
    if (missing.length > 0) return absent(missing);
    return { state: "pending", missing, description: "waiting for review" };
  }
  if (verdicts.some((v) => v !== "approve" && v !== "needs the owner")) {
    return red("the review does not approve this commit", missing);
  }
  const bench = pr.labels.some((l) => l.name === "bench" || l.name === "perf");
  if (bench && !pinnedTo("Bench A-B", (s) => prShas.has(s), "embedded_html")) missing.push("Bench A-B");
  for (const n of ["Review", "Decisions"]) {
    if (!pinnedTo(n, (s) => s === head)) missing.push(n);
  }
  if (missing.length > 0) return absent(missing);
  const needsOwner = verdicts.includes("needs the owner") || pr.labels.some((l) => l.name === "needs-owner");
  if (needsOwner && !gate.ownerApproved) {
    return red("needs-owner: waiting for the owner's approval of this commit");
  }
  return { state: "success", missing, description: "all artifacts present" };
}

type Fetch = (path: string) => Promise<unknown>;

function api(repo: string, token: string): Fetch {
  const base = process.env.GITHUB_API_URL ?? "https://api.github.com";
  return async (path) => {
    const res = await fetch(`${base}/repos/${repo}/${path}`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    });
    if (!res.ok) throw Object.assign(new Error(`GET ${path}: HTTP ${res.status}`), { status: res.status });
    return res.json();
  };
}

function fixture(dir: string): Fetch {
  const file = (path: string) =>
    path.startsWith("collaborators/")
      ? "permission"
      : path.includes("/reviews")
      ? "reviews"
      : path.includes("/comments")
        ? "comments"
        : path.includes("/artifacts")
          ? "artifacts"
          : path.includes("/commits")
            ? "commits"
            : "pr";
  return async (path) => {
    const name = join(dir, `${file(path)}.json`);
    // Fixtures written before the owner rule have no reviews.
    if (file(path) === "reviews" && !existsSync(name)) return [];
    return JSON.parse(readFileSync(name, "utf8"));
  };
}

/** The intent of the brain's default branch; any failure to read it stops the run. */
async function brainIntent(token: string): Promise<string> {
  const base = process.env.GITHUB_API_URL ?? "https://api.github.com";
  const res = await fetch(`${base}/repos/Xbuka/lago/contents/docs/intent.md`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github.raw+json" },
  });
  if (!res.ok) throw new Error(`GET lago intent: HTTP ${res.status}`);
  return res.text();
}

async function pages<T>(get: Fetch, path: string): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; page <= 30; page++) {
    const sep = path.includes("?") ? "&" : "?";
    const batch = (await get(`${path}${sep}per_page=100&page=${page}`)) as T[];
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

export async function check(
  get: Fetch,
  n: number,
  intent: () => Promise<string> = async () => "---\npause: false\n---",
): Promise<{ sha: string; result: Result }> {
  const pr = (await get(`pulls/${n}`)) as Pr;
  const comments = await pages<Comment>(get, `issues/${n}/comments`);
  const artifacts = await pages<Artifact>(get, `pulls/${n}/artifacts?commit_oid=all`);
  const commits = await pages<Commit>(get, `pulls/${n}/commits`);
  // A 404 means no access. Any other failure stops the run, so a real review is never dropped.
  const canPush = async (login: string) => {
    try {
      return hasWrite(((await get(`collaborators/${login}/permission`)) as { permission?: string }).permission);
    } catch (err) {
      if ((err as { status?: number }).status === 404) return false;
      throw err;
    }
  };
  const reviews = await trustedReviews(pr.head.sha, comments, canPush, pr.user?.login);
  const approvals = await pages<PrReview>(get, `pulls/${n}/reviews`);
  // An intent that cannot be read counts as paused, so the status is still written.
  const paused =
    isUpdatePr(pr) &&
    (await intent()
      .then(pauses)
      .catch((err) => {
        console.error(String(err));
        return true;
      }));
  const gate = { ownerApproved: ownerApproved(pr.head.sha, approvals), paused };
  return { sha: pr.head.sha, result: evaluate(pr, reviews, artifacts, commits, gate) };
}

async function main(argv: string[]): Promise<number> {
  const arg = (k: string) => {
    const idx = argv.indexOf(k);
    return idx >= 0 ? argv[idx + 1] : undefined;
  };
  const repo = arg("--repo");
  const n = Number(arg("--pr"));
  const dir = arg("--fixture");
  const dry = argv.includes("--dry-run") || dir !== undefined;
  const token = process.env.GITHUB_TOKEN ?? "";
  if (!repo || !Number.isInteger(n) || n <= 0 || (!dir && !token)) {
    console.error("usage: pr_artifacts_check.ts --repo <owner/name> --pr <n> [--dry-run] [--fixture <dir>] (GITHUB_TOKEN)");
    return 2;
  }
  const { sha, result } = dir
    ? await check(fixture(dir), n)
    : await check(api(repo, token), n, () => brainIntent(token));
  console.log(`BOIUNA_PR_ARTIFACTS ${JSON.stringify({ pr: n, sha, ...result })}`);
  if (dry) return 0;
  const base = process.env.GITHUB_API_URL ?? "https://api.github.com";
  const res = await fetch(`${base}/repos/${repo}/statuses/${sha}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    body: JSON.stringify({ state: result.state, context: CONTEXT, description: result.description.slice(0, 140) }),
  });
  if (!res.ok) {
    console.error(`POST statuses/${sha}: HTTP ${res.status}`);
    return 1;
  }
  return 0;
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(String(err));
      process.exit(1);
    },
  );
}
