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

// Small enough to travel between jobs in an environment variable.
export const MAX_BYTES = 85_000;

export interface Context {
  adr_path: string;
  answers: Extract<Result, { accepted: unknown }>;
  comment_url: string;
}

export interface File {
  path: string;
  content: string;
}

// The closing mark must be a whole line, or text appended to it would escape the comparison.
const frontmatter = (text: string) => text.match(/^---\n[\s\S]*?\n---(?=\n|$)/)?.[0] ?? "";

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
  if (!/^docs\/adr\/[A-Za-z0-9._-]+\.md$/.test(context.adr_path)) return ["the ADR path is not under docs/adr"];
  if (new Set(files.map((f) => f.path)).size !== files.length) errors.push("a path appears twice");
  if ((context.answers.accepted.length > 0 || context.answers.unclear.length > 0) && !files.some((f) => f.path === context.adr_path)) {
    errors.push("the ADR is missing, so the answers would be lost");
  }
  if (files.reduce((n, f) => n + Buffer.byteLength(f.content), 0) > MAX_BYTES) errors.push("proposal too large");

  for (const { path, content } of files) {
    // Only the ADR: the automation records answers, it does not research or write specs.
    const allowed = path === context.adr_path;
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
    if (path === context.adr_path) {
      if (!old) errors.push("the ADR is not in the checkout");
      errors.push(...checkAdr(old, content, context.answers), ...answerShape(content, context));
    }
  }
  return errors;
}

function checkAdr(old: string, next: string, answers: Context["answers"]): string[] {
  const errors: string[] = [];
  if (frontmatter(old) !== frontmatter(next)) errors.push("ADR frontmatter changed");
  const before = parseQuestions(old);
  const after = parseQuestions(next);
  errors.push(...after.errors);
  // A heading the parser does not read could take the answer line in place of the real question.
  if ((next.match(/^### Q\d+\./gm) ?? []).length !== after.questions.length) {
    errors.push("a question heading outside the Questions sections");
  }
  if (next.includes("\r")) errors.push("carriage return in the ADR");
  const accepted = new Set(answers.accepted.map((a) => a.n));
  const unclear = new Set(answers.unclear.map((u) => u.n));
  const highest = Math.max(0, ...before.questions.map((q) => q.n));

  for (const was of before.questions) {
    const now = after.questions.find((q) => q.n === was.n);
    if (!now) {
      errors.push(`Q${was.n}: removed`);
      continue;
    }
    const answered = was.open && accepted.has(was.n);
    const replaced = was.open && unclear.has(was.n);
    if (answered && now.status !== "answered") errors.push(`Q${was.n}: its answer was not recorded`);
    if (replaced && now.status !== "replaced") errors.push(`Q${was.n}: unclear, so it must be replaced`);
    if (!answered && !replaced && now.text !== was.text) errors.push(`Q${was.n}: changed without an answer`);
    if ((answered || replaced) && !kept(was.text, now.text)) errors.push(`Q${was.n}: its title or options were rewritten`);
  }
  const fresh = after.questions.filter((q) => q.n > highest && q.open).length;
  if (fresh < before.questions.filter((q) => q.open && unclear.has(q.n)).length) {
    errors.push("each unclear answer needs a new question");
  }
  for (const now of after.questions) {
    if (!before.questions.some((q) => q.n === now.n) && (now.n <= highest || !now.open)) {
      errors.push(`Q${now.n}: a new question needs a new number and starts open`);
    }
  }
  return errors;
}

/** Every original line survives, in order, except the status and the recommendation. */
function kept(was: string, now: string): boolean {
  const next = now.split("\n");
  let i = 0;
  return was
    .split("\n")
    .filter((l) => l.trim() && !/^(Status|Recommendation):/.test(l))
    .every((line) => {
      const at = next.indexOf(line, i);
      i = at + 1;
      return at >= 0;
    });
}

/** Lines of one question, from its heading to the next heading. */
function blockOf(lines: string[], n: number): [number, number] {
  const start = lines.findIndex((l) => l.match(/^### Q(\d+)\./)?.[1] === String(n));
  if (start < 0) return [0, 0];
  const after = lines.findIndex((l, i) => i > start && /^#{1,3} /.test(l));
  return [start, after < 0 ? lines.length : after];
}

/**
 * Each accepted question needs one `Status: answered` and one `Answer:` line that is a
 * paragraph of its own, so replacing that line cannot drop or keep anything else.
 */
function answerShape(adr: string, context: Context): string[] {
  const lines = adr.split("\n");
  return context.answers.accepted.flatMap(({ n }) => {
    const block = lines.slice(...blockOf(lines, n));
    const at = block.flatMap((l, i) => (/^Answer:/.test(l) ? [i] : []));
    const statuses = block.filter((l) => /^Status:/.test(l));
    if (statuses.length !== 1 || at.length !== 1) return [`Q${n}: needs exactly one Status and one Answer line`];
    const next = block[at[0] + 1] ?? "";
    return next.trim() && !/^(- |Status:|Recommendation:)/.test(next) ? [`Q${n}: text continues the Answer line`] : [];
  });
}

/** The `Answer:` line comes from the owner's comment, never from the model. */
export function recordAnswers(adr: string, context: Context): string {
  const lines = adr.split("\n");
  for (const answer of context.answers.accepted) {
    const [start, end] = blockOf(lines, answer.n);
    const at = lines.findIndex((l, i) => i > start && i < end && /^Answer:/.test(l));
    if (at < 0) continue;
    // Escaped, never removed: the owner's words stay as written and cannot form links or HTML.
    const value = answer.value.replace(/\s+/g, " ").replace(/[&`<>\[\]]/g, (c) => `&#${c.charCodeAt(0)};`);
    const how = answer.kind === "recommendation" ? " (the recommendation)" : "";
    lines[at] = `Answer: ${value}${how}. [Comment](${context.comment_url})`;
  }
  return lines.join("\n");
}

export function apply(dir: string, context: Context, files: File[]): string[] {
  let errors = check(dir, context, files);
  if (errors.length > 0) return errors;
  // The answer lines rewrite the ADR, so the rewritten text has to pass the same rules.
  const final = files.map((f) => (f.path === context.adr_path ? { ...f, content: recordAnswers(f.content, context) } : f));
  errors = check(dir, context, final);
  if (errors.length > 0) return errors;
  for (const { path, content } of final) {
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
