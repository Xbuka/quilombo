/**
 * Publish or delete Option A GitHub PR Artifacts for any Boiuna repository.
 *
 *   bun scripts/pr_artifacts.ts publish --repo <owner/name> --pr <n> [--sha <sha>] --name <name> --file <path> [--root <dir>]
 *   bun scripts/pr_artifacts.ts delete --repo <owner/name> --pr <n> --id <artifact_id_or_name>
 *   bun scripts/pr_artifacts.ts whoami
 *
 * Option A canonical names:
 *   - `Contract`  (PR-level, no `commit_oid`): deterministic Intent + Spec + Task(s) + ACs + verify_layers
 *   - `Proof`     (MANDATORY, HEAD SHA-pinned): detailed Core + Extended verification trail & run_record/1
 *   - `Review`    (SHA-pinned): rubric review, blast radius, anti-slop, security
 *   - `Decisions` (SHA-pinned): non-obvious choices, dogfood fixes, deferred backlog
 *   - `Bench A-B` (`embedded_html`, SHA-pinned): optional paired bench / perf / UX report
 *   - `Questions` (PR-level): the open round of a proposal that asks the owner (`LAG-ADR-018`)
 *
 * `publish` refuses, before any network request, files containing a `<script>` tag, an external
 * `src`/`href`, a local home path, or a gitleaks finding. Verifies `--sha` belongs to the PR
 * before writing. Retries HTTP 429 and 5xx up to three times honoring server delay headers.
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const NAMES = ["Contract", "Proof", "Review", "Decisions", "Bench A-B", "Questions"] as const;
/** Artifacts of the pull request itself, not of one commit. */
const PR_LEVEL: readonly string[] = ["Contract", "Questions"];
export const TRIES = 3;
const REPO_ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");

export interface Response {
  status: number;
  headers: Record<string, string>;
  json: unknown;
}

export type Api = (method: string, path: string, body?: unknown) => Promise<Response>;
export type Sleep = (ms: number) => Promise<void>;
export type LeakScanner = (root: string, file: string) => string[];

export interface PublishArgs {
  repo: string;
  pr: number;
  sha: string | null;
  name: string;
  file: string;
  root?: string;
  scanLeaks?: LeakScanner;
}

export class Refused extends Error {}

/** Scan a single file with gitleaks using `<root>/.gitleaks.toml` when present. */
export function scanFileWithGitleaks(root: string, file: string): string[] {
  const args = ["gitleaks", "detect", "--no-git", "--no-banner", "--redact", "--source", file];
  const cfg = join(root, ".gitleaks.toml");
  if (existsSync(cfg)) {
    args.push("--config", cfg);
  }
  const proc = Bun.spawnSync(args, { stdout: "pipe", stderr: "pipe" });
  if (proc.exitCode === 0) return [];
  const stderr = proc.stderr.toString().trim();
  const stdout = proc.stdout.toString().trim();
  const detail = (stderr || stdout || `exit ${proc.exitCode}`).split("\n").slice(0, 3).join(" | ");
  return [`gitleaks: ${detail}`];
}

/** Deterministic content rules checked before any network call. */
export function contentRules(
  text: string,
  file: string,
  root: string,
  scanLeaks: LeakScanner = scanFileWithGitleaks,
): string[] {
  const errors: string[] = [];
  if (/<script\b/i.test(text)) errors.push("script-tag");
  const ext = text.match(/\b(?:src|href)\s*=\s*["']?\s*(?:https?:)?\/\/[^\s"'>]+/i);
  if (ext) errors.push(`external-source: ${ext[0]}`);
  const home = text.match(/\/(?:Users|home)\/[A-Za-z][\w.-]*/);
  if (home) errors.push(`home-path: ${home[0]}`);
  errors.push(...scanLeaks(root, file));
  return errors;
}

/** Build the PR artifact payload (`type` always set; `commit_oid` omitted for pull request level artifacts). */
export function request(name: string, file: string, body: string, sha: string | null): Record<string, unknown> {
  const type = name === "Bench A-B" || /\.html?$/i.test(extname(file)) ? "embedded_html" : "generic";
  return PR_LEVEL.includes(name) ? { body, type } : { body, type, commit_oid: sha };
}

function delayMs(res: Response, attempt: number): number {
  const after = Number(res.headers["retry-after"]);
  if (Number.isFinite(after) && after >= 0) return after * 1000;
  const reset = Number(res.headers["x-ratelimit-reset"]);
  if (Number.isFinite(reset) && reset > 0) return Math.max(0, reset * 1000 - Date.now());
  return 2 ** attempt * 1000;
}

/** Execute one API call with retry on HTTP 429 and 5xx (max `TRIES` attempts). */
export async function call(api: Api, sleep: Sleep, method: string, path: string, body?: unknown): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const res = await api(method, path, body);
    const retry = res.status === 429 || res.status >= 500;
    if (!retry) {
      if (res.status >= 400) {
        const msg = typeof res.json === "object" && res.json !== null && "message" in res.json
          ? String((res.json as { message?: unknown }).message ?? "")
          : "";
        throw new Error(`${method} ${path}: HTTP ${res.status} ${JSON.stringify(msg)}`);
      }
      return res;
    }
    if (attempt >= TRIES) throw new Error(`${method} ${path}: HTTP ${res.status} after ${TRIES} tries`);
    await sleep(delayMs(res, attempt));
  }
}

async function prCommits(api: Api, sleep: Sleep, repo: string, pr: number): Promise<string[]> {
  const shas: string[] = [];
  for (let page = 1; ; page++) {
    const res = await call(api, sleep, "GET", `repos/${repo}/pulls/${pr}/commits?per_page=100&page=${page}`);
    const batch = (res.json as { sha: string }[]).map((c) => c.sha);
    shas.push(...batch);
    if (batch.length < 100) return shas;
  }
}

/** Validate locally, verify commit membership on the PR, and publish one PR artifact. */
export async function publish(api: Api, sleep: Sleep, args: PublishArgs): Promise<Record<string, unknown>> {
  if (!(NAMES as readonly string[]).includes(args.name)) {
    throw new Refused(`unknown name: ${args.name} (one of ${NAMES.join(", ")})`);
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(args.repo)) {
    throw new Refused(`bad repo: ${args.repo}`);
  }
  if (!PR_LEVEL.includes(args.name) && !/^[0-9a-f]{40}$/.test(args.sha ?? "")) {
    throw new Refused(`${args.name} needs --sha, a full 40-char commit SHA`);
  }
  let text = readFileSync(args.file, "utf8");
  const bad = contentRules(text, args.file, args.root ?? REPO_ROOT, args.scanLeaks);
  if (bad.length > 0) {
    throw new Refused(`refused ${basename(args.file)}: ${bad.join("; ")}`);
  }
  if (!PR_LEVEL.includes(args.name)) {
    const prResp = await call(api, sleep, "GET", `repos/${args.repo}/pulls/${args.pr}`);
    const head = (prResp.json as { head: { sha: string } }).head.sha;
    if (!(await prCommits(api, sleep, args.repo, args.pr)).includes(args.sha as string)) {
      throw new Refused(`${args.sha} is not a commit of PR #${args.pr}`);
    }
    if (args.sha !== head) {
      const line = `History: reviewed ${args.sha}, head is ${head}`;
      text = request(args.name, args.file, "", null).type === "embedded_html"
        ? `<p>${line}</p>\n${text}`
        : `${line}\n\n${text}`;
    }
  }
  const path = `repos/${args.repo}/pulls/${args.pr}/artifacts/${encodeURIComponent(args.name)}`;
  const res = await call(api, sleep, "PUT", path, request(args.name, args.file, text, args.sha));
  return (res.json as Record<string, unknown>) ?? {};
}

/** Delete one PR artifact by numeric ID or exact name. */
export async function deleteArtifact(
  api: Api,
  sleep: Sleep,
  repo: string,
  pr: number,
  identifier: string,
): Promise<void> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new Refused(`bad repo: ${repo}`);
  }
  if (!identifier.trim()) {
    throw new Refused("delete needs --id <artifact_id_or_name>");
  }
  const path = `repos/${repo}/pulls/${pr}/artifacts/${encodeURIComponent(identifier)}`;
  await call(api, sleep, "DELETE", path);
}

export async function whoami(api: Api, sleep: Sleep): Promise<string> {
  const res = await call(api, sleep, "GET", "user");
  return String((res.json as { login: string }).login);
}

export const ghApi: Api = async (method, path, body) => {
  const args = ["gh", "api", "--include", "-X", method, path, ...(body === undefined ? [] : ["--input", "-"])];
  const proc = Bun.spawnSync(args, {
    stdin: body === undefined ? "ignore" : Buffer.from(JSON.stringify(body)),
    stdout: "pipe",
    stderr: "pipe",
  });
  const out = proc.stdout.toString();
  const status = Number(out.match(/^HTTP\/[\d.]+ (\d{3})/)?.[1]);
  if (!status) throw new Error(`gh api ${method} ${path}: ${proc.stderr.toString().trim() || "no response"}`);
  const split = out.search(/\r?\n\r?\n/);
  const headers: Record<string, string> = {};
  for (const line of out.slice(0, split).split(/\r?\n/).slice(1)) {
    const idx = line.indexOf(":");
    if (idx > 0) headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
  }
  const raw = out.slice(split).trim();
  let json: unknown = null;
  try {
    json = raw ? JSON.parse(raw) : null;
  } catch {
    json = { message: raw.slice(0, 200) };
  }
  return { status, headers, json };
};

const realSleep: Sleep = (ms) => new Promise((resolveFn) => setTimeout(resolveFn, ms));

function flag(argv: string[], name: string): string | undefined {
  const idx = argv.indexOf(name);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

export async function main(argv: string[], api: Api = ghApi, sleep: Sleep = realSleep): Promise<number> {
  try {
    if (argv[0] === "whoami") {
      console.log(await whoami(api, sleep));
      return 0;
    }
    if (argv[0] === "publish") {
      const [repo, pr, name, file] = ["--repo", "--pr", "--name", "--file"].map((f) => flag(argv, f));
      if (!repo || !pr || !name || !file || !/^\d+$/.test(pr)) {
        throw new Refused("publish needs --repo, --pr <n>, --name and --file");
      }
      const root = flag(argv, "--root");
      const out = await publish(api, sleep, {
        repo,
        pr: Number(pr),
        sha: flag(argv, "--sha") ?? null,
        name,
        file,
        root: root ? resolve(root) : undefined,
      });
      console.log(`BOIUNA_PR_ARTIFACT ${JSON.stringify({ repo, pr: Number(pr), name, id: out.id ?? null, commit_oid: out.commit_oid ?? null })}`);
      return 0;
    }
    if (argv[0] === "delete") {
      const [repo, pr, id] = ["--repo", "--pr", "--id"].map((f) => flag(argv, f));
      if (!repo || !pr || !id || !/^\d+$/.test(pr)) {
        throw new Refused("delete needs --repo, --pr <n> and --id <artifact_id_or_name>");
      }
      await deleteArtifact(api, sleep, repo, Number(pr), id);
      console.log(`BOIUNA_PR_ARTIFACT_DELETED ${JSON.stringify({ repo, pr: Number(pr), id })}`);
      return 0;
    }
    console.error("usage: pr_artifacts.ts publish --repo <owner/name> --pr <n> [--sha <sha>] --name <name> --file <path> [--root <dir>] | delete --repo <owner/name> --pr <n> --id <id_or_name> | whoami");
    return 2;
  } catch (err) {
    console.error(`pr_artifacts: ${(err as Error).message}`);
    return 1;
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
