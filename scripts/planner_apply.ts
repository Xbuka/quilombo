/**
 * Apply the planner model's proposed files to a checkout of the pull request. The proposal
 * is shaped by untrusted text, so every rule is checked before anything is written
 * (`LAG-ADR-018`, section 6).
 *
 *   bun scripts/planner_apply.ts --dir <checkout> --context <context.json> --proposed <out.json>
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseQuestions, type Result } from "./planner_answers";

export const MAX_BYTES = 150_000;
const RESEARCH = /^docs\/research\/(?!README\.md$)[a-z0-9][a-z0-9-]*\.md$/;

export interface Context {
  adr_path: string;
  spec_path: string | null;
  answers: Extract<Result, { accepted: unknown }>;
}

export interface File {
  path: string;
  content: string;
}

const frontmatter = (text: string) => text.match(/^---\n[\s\S]*?\n---/)?.[0] ?? "";
const delivery = (text: string) => text.match(/^delivery:.*$/m)?.[0] ?? "";

/** True when the path or any parent inside the checkout is a symbolic link. */
function linked(dir: string, path: string): boolean {
  const parts = path.split("/");
  return parts.some((_, i) => {
    const full = join(dir, ...parts.slice(0, i + 1));
    try {
      return lstatSync(full).isSymbolicLink();
    } catch {
      return false;
    }
  });
}

/** Reasons to refuse the whole proposal. Empty means it may be written. */
export function check(dir: string, context: Context, files: File[]): string[] {
  const errors: string[] = [];
  if (!Array.isArray(files) || files.length === 0) return ["no file proposed"];
  if (files.some((f) => typeof f?.path !== "string" || typeof f?.content !== "string")) return ["malformed file"];
  if (new Set(files.map((f) => f.path)).size !== files.length) errors.push("a path appears twice");
  if (files.reduce((n, f) => n + Buffer.byteLength(f.content), 0) > MAX_BYTES) errors.push("proposal too large");

  for (const { path, content } of files) {
    const allowed = path === context.adr_path || path === context.spec_path || RESEARCH.test(path);
    if (!allowed) {
      errors.push(`path not allowed: ${path.slice(0, 80)}`);
      continue;
    }
    if (linked(dir, path)) {
      errors.push(`symbolic link: ${path}`);
      continue;
    }
    if (/sk-ant-[A-Za-z0-9_-]{8}/.test(content)) errors.push(`credential in ${path}`);
    const full = join(dir, path);
    const old = existsSync(full) ? readFileSync(full, "utf8") : "";
    if (path === context.adr_path) errors.push(...checkAdr(old, content, context.answers));
    if (path === context.spec_path && delivery(old) !== delivery(content)) errors.push("spec delivery changed");
  }
  return errors;
}

function checkAdr(old: string, next: string, answers: Context["answers"]): string[] {
  const errors: string[] = [];
  if (frontmatter(old) !== frontmatter(next)) errors.push("ADR frontmatter changed");
  const before = parseQuestions(old);
  const after = parseQuestions(next);
  errors.push(...after.errors);
  const accepted = new Set(answers.accepted.map((a) => a.n));
  const unclear = new Set(answers.unclear.map((u) => u.n));
  const highest = Math.max(0, ...before.questions.map((q) => q.n));

  for (const was of before.questions) {
    const now = after.questions.find((q) => q.n === was.n);
    if (!now) {
      if (!unclear.has(was.n)) errors.push(`Q${was.n}: removed`);
    } else if (now.text !== was.text && !(was.open && !now.open && accepted.has(was.n))) {
      errors.push(`Q${was.n}: changed without an accepted answer`);
    }
  }
  for (const now of after.questions) {
    if (!before.questions.some((q) => q.n === now.n) && (now.n <= highest || !now.open)) {
      errors.push(`Q${now.n}: a new question needs a new number and starts open`);
    }
  }
  return errors;
}

export function apply(dir: string, context: Context, files: File[]): string[] {
  const errors = check(dir, context, files);
  if (errors.length > 0) return errors;
  for (const { path, content } of files) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content, "utf8");
  }
  return [];
}

function flag(argv: string[], name: string): string {
  const i = argv.indexOf(name);
  const value = i >= 0 ? argv[i + 1] : undefined;
  if (!value) throw new Error(`missing ${name}`);
  return value;
}

export function main(argv: string[]): number {
  try {
    const context = JSON.parse(readFileSync(flag(argv, "--context"), "utf8")) as Context;
    const proposed = JSON.parse(readFileSync(flag(argv, "--proposed"), "utf8")) as { files: File[] };
    const errors = apply(flag(argv, "--dir"), context, proposed.files);
    for (const error of errors) console.error(`planner_apply: ${error}`);
    return errors.length === 0 ? 0 : 1;
  } catch (err) {
    console.error(`planner_apply: ${(err as Error).message}`);
    return 1;
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
