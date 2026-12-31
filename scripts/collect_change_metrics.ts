/**
 * Change metrics of every Xbuka repo (LAG-S-011): merged pull requests, their usage markers
 * (`change_usage/1`) and the owner interventions GitHub records.
 *
 *   bun scripts/collect_change_metrics.ts [--org Xbuka] [--repos a,b] [--days 7] [--until <iso>] [--out <file>] [--strict]
 *
 * An unmeasured value is `null`, never zero, and quota kinds are never summed. The report
 * carries numbers and repo names only: no comment, title or author text.
 */
import { writeFileSync } from "node:fs";

export const MARKER = "<!-- change_usage/1 -->";
const KINDS = ["subscription", "metered_usd", "local_zero"] as const;
export type QuotaKind = (typeof KINDS)[number];

export interface ChangeUsage {
  schema_version: "change_usage/1";
  agent: string;
  owner_asks: number | null;
  tokens_in: number | null;
  tokens_out: number | null;
  usd: number | null;
  quota_units: number | null;
  quota_kind: QuotaKind | null;
}

export interface MergedPull {
  repo: string;
  number: number;
  labels: string[];
  reviews: Array<{ state: string; bot: boolean; author: string }>;
  comments: Array<{ author: string; body: string }>;
}

export interface Change {
  repo: string;
  number: number;
  owner_interventions: number | null;
  tokens_in: number | null;
  tokens_out: number | null;
  usd: number | null;
  quota_units: number | null;
  quota_kind: QuotaKind | null;
}

/** `true` or `false` for write access, `null` when it cannot be checked. */
export type CanWrite = (repo: string, author: string) => boolean | null;

const FIELDS = [
  "schema_version",
  "agent",
  "owner_asks",
  "tokens_in",
  "tokens_out",
  "usd",
  "quota_units",
  "quota_kind",
];

const count = (v: unknown) => v === null || (Number.isInteger(v) && (v as number) >= 0);
const amount = (v: unknown) => v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0);

/** The usage in a marker comment, or `null` when it does not match `change_usage/1`. */
export function parseMarker(body: string): ChangeUsage | null {
  if (!body.startsWith(MARKER)) return null;
  const block = /^\s*```json\r?\n([\s\S]*?)\r?\n```\s*$/.exec(body.slice(MARKER.length));
  if (!block) return null;
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(block[1]!);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const keys = Object.keys(v);
  if (keys.length !== FIELDS.length || !FIELDS.every((f) => keys.includes(f))) return null;
  const kindOk = v.quota_kind === null || KINDS.includes(v.quota_kind as QuotaKind);
  const ok =
    v.schema_version === "change_usage/1" &&
    typeof v.agent === "string" &&
    v.agent.length > 0 &&
    count(v.owner_asks) &&
    count(v.tokens_in) &&
    count(v.tokens_out) &&
    amount(v.usd) &&
    amount(v.quota_units) &&
    kindOk &&
    (v.quota_units === null || v.quota_kind !== null);
  return ok ? (v as unknown as ChangeUsage) : null;
}

/** One change per merged pull request; the last marker from a writer wins. */
export function toChange(pull: MergedPull, canWrite: CanWrite): { change: Change; unverified: number } {
  let usage: ChangeUsage | null = null;
  let unverified = 0;
  for (const comment of pull.comments) {
    const parsed = parseMarker(comment.body);
    if (!parsed) continue;
    const access = canWrite(pull.repo, comment.author);
    if (access === null) unverified += 1;
    if (access) usage = parsed;
  }
  // Anyone can review a public repo, so a review counts only from a writer, like a marker.
  let changesRequested = 0;
  for (const review of pull.reviews) {
    if (review.state !== "CHANGES_REQUESTED" || review.bot) continue;
    const access = canWrite(pull.repo, review.author);
    if (access === null) unverified += 1;
    if (access) changesRequested += 1;
  }
  const needsOwner = pull.labels.includes("needs-owner") ? 1 : 0;
  const asks = usage?.owner_asks ?? null;
  return {
    unverified,
    change: {
      repo: pull.repo,
      number: pull.number,
      owner_interventions: asks === null ? null : asks + changesRequested + needsOwner,
      tokens_in: usage?.tokens_in ?? null,
      tokens_out: usage?.tokens_out ?? null,
      usd: usage?.usd ?? null,
      quota_units: usage?.quota_units ?? null,
      quota_kind: usage?.quota_units == null ? null : usage.quota_kind,
    },
  };
}

export interface Total {
  value: number | null;
  measured: number;
}

function total(changes: Change[], pick: (c: Change) => number | null): Total {
  const values = changes.map(pick).filter((v): v is number => v !== null);
  const sum = values.reduce((a, b) => a + b, 0);
  return { value: values.length ? Math.round(sum * 1e6) / 1e6 : null, measured: values.length };
}

export interface RepoMetrics {
  repo: string;
  changes: number;
  usd: Total;
  tokens_in: Total;
  tokens_out: Total;
  owner_interventions: Total;
  quota: Partial<Record<QuotaKind, Total>>;
}

export function summarize(repo: string, changes: Change[]): RepoMetrics {
  const quota: Partial<Record<QuotaKind, Total>> = {};
  for (const kind of KINDS) {
    const sum = total(changes, (c) => (c.quota_kind === kind ? c.quota_units : null));
    if (sum.measured) quota[kind] = sum;
  }
  return {
    repo,
    changes: changes.length,
    usd: total(changes, (c) => c.usd),
    tokens_in: total(changes, (c) => c.tokens_in),
    tokens_out: total(changes, (c) => c.tokens_out),
    owner_interventions: total(changes, (c) => c.owner_interventions),
    quota,
  };
}

export function collectChangeMetrics(repos: string[], pulls: MergedPull[], canWrite: CanWrite) {
  let unverified = 0;
  const changes = pulls.map((pull) => {
    const result = toChange(pull, canWrite);
    unverified += result.unverified;
    return result.change;
  });
  return {
    repos: repos.map((repo) => summarize(repo, changes.filter((c) => c.repo === repo))),
    all: summarize("all", changes),
    unverified,
  };
}

export function renderReport(
  metrics: ReturnType<typeof collectChangeMetrics>,
  window: { since: string; until: string },
): string {
  const rows = [...metrics.repos, metrics.all];
  const cell = (t: Total, changes: number) =>
    `${t.value ?? "missing"} (${t.measured}/${changes})`;
  const quota = (m: RepoMetrics) =>
    Object.entries(m.quota)
      .map(([kind, t]) => `${kind}: ${cell(t, m.changes)}`)
      .join("; ") || `missing (0/${m.changes})`;
  return [
    "# Change metrics",
    "",
    `Merged pull requests from ${window.since} to ${window.until}. Each value shows how many`,
    "changes have it: `value (measured/changes)`. `missing` means unmeasured, not zero.",
    "",
    "| Repo | Verified changes | USD | Tokens in | Tokens out | Quota by kind | Owner interventions |",
    "| --- | ---: | ---: | ---: | ---: | --- | ---: |",
    ...rows.map(
      (m) =>
        `| \`${m.repo}\` | ${m.changes} | ${cell(m.usd, m.changes)} | ${cell(m.tokens_in, m.changes)} | ` +
        `${cell(m.tokens_out, m.changes)} | ${quota(m)} | ${cell(m.owner_interventions, m.changes)} |`,
    ),
    "",
    `Markers and reviews whose author's access could not be checked (ignored): ${metrics.unverified}.`,
    "Dismissed reviews and removed `needs-owner` labels are not counted.",
    "",
  ].join("\n");
}

/** Retries what passes on its own (server errors and rate limits), so one of them does not lose a week. */
export function retry<T>(call: () => T, wait = (ms: number) => Bun.sleepSync(ms)): T {
  for (let attempt = 1; ; attempt++) {
    try {
      return call();
    } catch (error) {
      if (attempt === 4 || !/HTTP 5\d\d|rate limit/i.test(String(error))) throw error;
      wait(attempt * 15_000);
    }
  }
}

function gh(path: string): any {
  return retry(() => ghOnce(path));
}

function ghOnce(path: string): any {
  const proc = Bun.spawnSync(["gh", "api", path], { stdout: "pipe", stderr: "pipe" });
  if (proc.exitCode !== 0) throw new Error(`gh api ${path}: ${proc.stderr.toString().trim()}`);
  return JSON.parse(proc.stdout.toString());
}

function pages(path: string, get = gh): any[] {
  const all: any[] = [];
  const sep = path.includes("?") ? "&" : "?";
  for (let page = 1; ; page++) {
    const batch = get(`${path}${sep}per_page=100&page=${page}`);
    all.push(...batch);
    if (batch.length < 100) return all;
  }
}

/** Pull requests merged into the default branch inside `[since, until)`, each one once. */
export function mergedPulls(
  org: string,
  repo: string,
  since: string,
  until: string,
  get = gh,
): MergedPull[] {
  // A pull request updated while paging shifts the pages, so it can come back twice.
  const found = new Map<number, any>();
  for (let page = 1; ; page++) {
    const batch = get(
      `repos/${org}/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`,
    );
    for (const p of batch) found.set(p.number, p);
    // Sorted by update time, and a merge is an update: older pages cannot be in the window.
    if (batch.length < 100 || Date.parse(batch.at(-1).updated_at) < Date.parse(since)) break;
  }
  const inWindow = (at: string) => Date.parse(at) >= Date.parse(since) && Date.parse(at) < Date.parse(until);
  return [...found.values()]
    .filter((p) => p.merged_at && inWindow(p.merged_at) && p.base.ref === p.base.repo.default_branch)
    .map((p) => ({
      repo,
      number: p.number,
      labels: p.labels.map((l: any) => l.name),
      reviews: pages(`repos/${org}/${repo}/pulls/${p.number}/reviews`, get).map((r) => ({
        state: r.state,
        bot: r.user?.type === "Bot",
        author: r.user?.login ?? "",
      })),
      comments: pages(`repos/${org}/${repo}/issues/${p.number}/comments`, get).map((c) => ({
        author: c.user?.login ?? "",
        body: c.body ?? "",
      })),
    }));
}

/** A 404 means no access. Any other failure fails a strict run instead of hiding markers. */
export function accessChecker(org: string, strict: boolean, get = gh): CanWrite {
  const seen = new Map<string, boolean | null>();
  return (repo, author) => {
    const key = `${repo}/${author}`;
    if (!seen.has(key)) {
      try {
        const { permission } = get(`repos/${org}/${repo}/collaborators/${encodeURIComponent(author)}/permission`);
        seen.set(key, permission === "admin" || permission === "write");
      } catch (error) {
        if (String(error).includes("HTTP 404")) seen.set(key, false);
        else if (strict) throw error;
        else seen.set(key, null);
      }
    }
    return seen.get(key)!;
  };
}

if (import.meta.main) {
  const flag = (name: string) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const org = flag("org") ?? "Xbuka";
  const days = Number(flag("days") ?? "7");
  // Midnight UTC by default: consecutive weekly runs neither overlap nor leave a gap.
  const until = new Date(flag("until") ?? new Date().toISOString().slice(0, 10));
  if (!(days > 0) || Number.isNaN(until.getTime())) throw new Error("invalid --days or --until");
  const window = {
    since: new Date(until.getTime() - days * 86_400_000).toISOString(),
    until: until.toISOString(),
  };
  // Public repos only: the report lives in a public repo.
  const repos =
    flag("repos")?.split(",") ??
    pages(`orgs/${org}/repos?type=public`)
      .filter((r) => !r.archived)
      .map((r) => r.name as string)
      .sort();
  const pulls = repos.flatMap((repo) => mergedPulls(org, repo, window.since, window.until));
  const report = renderReport(collectChangeMetrics(repos, pulls, accessChecker(org, process.argv.includes("--strict"))), window);
  const out = flag("out");
  if (out) writeFileSync(out, report);
  else console.log(report);
}
