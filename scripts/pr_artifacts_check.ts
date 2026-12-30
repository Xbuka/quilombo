/**
 * `pr-artifacts` commit status evaluator for Boiuna repositories (Option A).
 *
 *   bun scripts/pr_artifacts_check.ts --repo <owner/name> --pr <n> [--dry-run] [--fixture <dir>]
 *
 * Option A fail-closed rules:
 *   R1 Contract                   PR-level; required on contract YAML changes or `spec/*` / `feat/*` head branch
 *   R2 Proof                      MANDATORY upfront, pinned to HEAD SHA on contract changes or `spec/*` / `feat/*`
 *   R3 Bench A-B (embedded_html)  label `bench` or `perf`, pinned to a commit of the PR
 *   R4 Review, Decisions          every PR once a rubric review comment for HEAD exists, pinned to HEAD SHA
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface Pr {
  number: number;
  body: string | null;
  head: { sha: string; ref: string };
  labels: { name: string }[];
}
export interface PrFile {
  filename: string;
}
export interface Comment {
  body: string | null;
  user?: { login?: string } | null;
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
const CONTRACT_PATH = /^docs\/(?:.+\/)?(?:specs|tasks|milestones)\/.*\.ya?ml$|^docs\/(?:.+\/)?specs\/|^intents\/.+\.spec\.md$/;
const RUBRIC_HEADER = /^#{1,3}\s*Review:\s*rubric v\d+/m;
const REVIEWED_SHA = /Reviewed SHA `([0-9a-f]{7,40})`/;

/** A rubric review comment matching the current PR head SHA. */
export function reviewedHead(head: string, comments: Comment[]): boolean {
  return comments.some((c) => {
    const body = c.body ?? "";
    const sha = REVIEWED_SHA.exec(body)?.[1];
    return RUBRIC_HEADER.test(body) && sha !== undefined && head.startsWith(sha);
  });
}

const TRUSTED_BOTS = new Set(["claude[bot]"]);

/**
 * The rubric reviews of `head` written by someone who can push. `author_association` is not
 * used: the workflow token sees a private organization member as an outsider.
 */
export async function trustedReviews<T extends Comment>(
  head: string,
  comments: T[],
  canPush: (login: string) => Promise<boolean>,
): Promise<T[]> {
  const known = new Map<string, boolean>();
  const trusted: T[] = [];
  for (const c of comments.filter((c) => reviewedHead(head, [c]))) {
    const login = c.user?.login ?? "";
    if (TRUSTED_BOTS.has(login)) trusted.push(c);
    else if (/^[\w-]+$/.test(login)) {
      if (!known.has(login)) known.set(login, await canPush(login));
      if (known.get(login)) trusted.push(c);
    }
  }
  return trusted;
}

export const hasWrite = (permission: unknown): boolean => permission === "admin" || permission === "write";

export function isArtifactManagedBranch(ref: string): boolean {
  return ref.startsWith("spec/") || ref.startsWith("feat/");
}

export function evaluate(
  pr: Pr & { files?: PrFile[] },
  comments: Comment[],
  artifacts: Artifact[],
  commits: Commit[],
): Result {
  const head = pr.head.sha;
  const managedBranch = isArtifactManagedBranch(pr.head.ref);
  const changesContract = (pr.files ?? []).some((f) => CONTRACT_PATH.test(f.filename));
  const requiresContractAndProof = managedBranch || changesContract;
  const prShas = new Set(commits.map((c) => c.sha));
  // Only the second line counts, where CI writes it: a rubric review quoting the marker still counts.
  const judgeOnly = (a: Artifact) => a.name === "Review" && a.body?.split(/\r?\n/)[1] === JUDGE_ONLY;
  const named = (n: string) => artifacts.filter((a) => a.name === n && !judgeOnly(a));
  const pinnedTo = (n: string, ok: (sha: string) => boolean, type?: string) =>
    named(n).some((a) => a.commit_oid !== null && ok(a.commit_oid) && (!type || a.type === type));
  const missing: string[] = [];

  if (requiresContractAndProof) {
    if (named("Contract").length === 0) missing.push("Contract");
    if (!pinnedTo("Proof", (s) => s === head)) missing.push("Proof");
  }

  const requiresBench = pr.labels.some((l) => l.name === "bench" || l.name === "perf");
  const reviewed = reviewedHead(head, comments);
  if (reviewed) {
    if (requiresBench && !pinnedTo("Bench A-B", (s) => prShas.has(s), "embedded_html")) {
      missing.push("Bench A-B");
    }
    for (const n of ["Review", "Decisions"]) {
      if (!pinnedTo(n, (s) => s === head)) missing.push(n);
    }
  }
  if (missing.length > 0) {
    return { state: "failure", missing, description: `missing: ${missing.join(", ")}` };
  }
  if (requiresContractAndProof && !reviewed) {
    return { state: "pending", missing, description: "waiting for review" };
  }
  return { state: "success", missing, description: reviewed ? "all artifacts present" : "nothing applies yet" };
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
      : path.includes("/files")
      ? "files"
      : path.includes("/comments")
        ? "comments"
        : path.includes("/artifacts")
          ? "artifacts"
          : path.includes("/commits")
            ? "commits"
            : "pr";
  return async (path) => JSON.parse(readFileSync(join(dir, `${file(path)}.json`), "utf8"));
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

export async function check(get: Fetch, n: number): Promise<{ sha: string; result: Result }> {
  const pr = (await get(`pulls/${n}`)) as Pr;
  const files = await pages<PrFile>(get, `pulls/${n}/files`);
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
  const reviews = await trustedReviews(pr.head.sha, comments, canPush);
  return { sha: pr.head.sha, result: evaluate({ ...pr, files }, reviews, artifacts, commits) };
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
  const { sha, result } = await check(dir ? fixture(dir) : api(repo, token), n);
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
