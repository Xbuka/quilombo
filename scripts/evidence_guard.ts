/**
 * Fail-closed privacy and Bronze isolation guard for Evidence GitOps diffs.
 *
 * Ensures only allowlisted sanitized outputs enter GitOps PRs, rejecting local
 * Bronze corpora, raw agent session files, local home paths, and secret tokens.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix, relative, resolve, sep } from "node:path";

export const DEFAULT_ALLOWED_PREFIXES: readonly string[] = [
  "docs/baselines/",
  "docs/evidence/",
  "policies/rule_scores.json",
  "STATUS.md",
];

const BRONZE_MARKERS: readonly string[] = [
  "opencode.db",
  ".claude",
  ".gemini",
  ".pi/agent",
  "bronze/",
  ".storage/",
  "feedback_ledger.jsonl",
  "sessions/",
  "transcript_full.jsonl",
  "transcript.jsonl",
];

const HOME_PATH_PATTERNS: readonly RegExp[] = [
  new RegExp("/(?:Users|home)/[A-Za-z][\\w.-]*"),
  new RegExp("[A-Za-z]:\\\\Users\\\\[A-Za-z][\\w.-]*"),
];

const SECRET_PATTERNS: readonly Array<{ id: string; regex: RegExp }> = [
  { id: "github_classic_token", regex: new RegExp("gh[ps]_[A-Za-z0-9]{20,}") },
  { id: "github_pat", regex: new RegExp("github_" + "pat_[A-Za-z0-9_]{20,}") },
  { id: "google_api_key", regex: new RegExp("AI" + "za[0-9A-Za-z_-]{20,}") },
  { id: "provider_sk_key", regex: new RegExp("\\bsk" + "-[A-Za-z0-9]{20,}") },
  { id: "doppler_token", regex: new RegExp("dp\\.st\\.[A-Za-z0-9._-]+") },
  { id: "private_key_block", regex: new RegExp("-----BEGIN [A-Z ]*PRIVATE KEY-----") },
];

export interface GuardEntry {
  path: string;
  content: string;
}

export interface GuardViolation {
  path: string;
  rule: string;
  detail: string;
}

export interface GuardResult {
  ok: boolean;
  checked: number;
  violations: GuardViolation[];
}

function normalizeRelPath(raw: string): string {
  return raw.split("\\").join("/");
}

function isAllowedPath(relPath: string, allowedPrefixes: readonly string[]): boolean {
  return allowedPrefixes.some((prefix) =>
    prefix.endsWith("/") ? relPath.startsWith(prefix) : relPath === prefix,
  );
}

/** Check text for home paths, Bronze markers, or known secret token prefixes. */
export function findSensitiveMarkers(text: string): Array<{ rule: string; detail: string }> {
  const findings: Array<{ rule: string; detail: string }> = [];
  const lower = text.toLowerCase();
  for (const marker of BRONZE_MARKERS) {
    if (lower.includes(marker.toLowerCase())) {
      findings.push({ rule: "bronze_marker", detail: `forbidden marker '${marker}'` });
    }
  }
  for (const pattern of HOME_PATH_PATTERNS) {
    if (pattern.test(text)) {
      findings.push({ rule: "home_path", detail: "forbidden local home path detected" });
      break;
    }
  }
  for (const { id, regex } of SECRET_PATTERNS) {
    if (regex.test(text)) {
      findings.push({ rule: "secret_token", detail: `matched secret pattern '${id}'` });
    }
  }
  return findings;
}

/** Validate every candidate GitOps file entry against allowlist and privacy rules. */
export function assertNoBronzeLeak(
  entries: readonly GuardEntry[],
  allowedPrefixes: readonly string[] = DEFAULT_ALLOWED_PREFIXES,
): GuardResult {
  const violations: GuardViolation[] = [];
  for (const entry of entries) {
    const norm = normalizeRelPath(entry.path);
    const cleaned = posix.normalize(norm);
    if (!norm || norm.startsWith("/") || /^[A-Za-z]:\//.test(norm) || cleaned.startsWith("..")) {
      violations.push({ path: norm, rule: "path_traversal", detail: "absolute or escaping path refused" });
      continue;
    }
    if (!isAllowedPath(cleaned, allowedPrefixes)) {
      violations.push({ path: cleaned, rule: "disallowed_path", detail: "path is outside GitOps allowlist" });
    }
    for (const f of findSensitiveMarkers(cleaned)) {
      violations.push({ path: cleaned, rule: f.rule, detail: `path contains ${f.detail}` });
    }
    for (const f of findSensitiveMarkers(entry.content)) {
      violations.push({ path: cleaned, rule: f.rule, detail: `content contains ${f.detail}` });
    }
  }
  return { ok: violations.length === 0, checked: entries.length, violations };
}

function collectFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...collectFiles(full));
    } else if (st.isFile()) {
      out.push(full);
    }
  }
  return out;
}

/** Scan every file under `dir` relative to `dir` using `assertNoBronzeLeak`. */
export function scanDirectoryForBronzeLeaks(
  dir: string,
  allowedPrefixes: readonly string[] = DEFAULT_ALLOWED_PREFIXES,
): GuardResult {
  const root = resolve(dir);
  if (!existsSync(root)) {
    return {
      ok: false,
      checked: 0,
      violations: [{ path: ".", rule: "missing_dir", detail: "scan directory does not exist" }],
    };
  }
  const files = collectFiles(root);
  const entries: GuardEntry[] = files.map((file) => ({
    path: relative(root, file).split(sep).join("/"),
    content: readFileSync(file, "utf8"),
  }));
  return assertNoBronzeLeak(entries, allowedPrefixes);
}

function main(argv: string[]): number {
  let dir: string | null = null;
  const allowPrefixes: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--dir" && argv[i + 1]) {
      dir = argv[i + 1];
      i += 1;
    } else if (argv[i] === "--allow-prefix" && argv[i + 1]) {
      allowPrefixes.push(argv[i + 1]);
      i += 1;
    } else {
      console.error(`evidence_guard: unknown argument '${argv[i]}'`);
      return 2;
    }
  }
  if (!dir) {
    console.error("usage: evidence_guard.ts --dir <dir> [--allow-prefix <prefix>...]");
    return 2;
  }
  const result = scanDirectoryForBronzeLeaks(
    dir,
    allowPrefixes.length > 0 ? allowPrefixes : DEFAULT_ALLOWED_PREFIXES,
  );
  if (!result.ok) {
    for (const v of result.violations) {
      console.error(`FAIL evidence-guard [${v.rule}] ${v.path}: ${v.detail}`);
    }
    console.error(`evidence-guard FAILED: ${result.violations.length} violation(s) across ${result.checked} file(s).`);
    return 1;
  }
  console.log(`OK evidence-guard: ${result.checked} file(s) clean.`);
  return 0;
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)));
}
