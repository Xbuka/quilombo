/**
 * Read the question block of a proposal and the owner's answers (`LAG-ADR-018`,
 * `lago/docs/standards/PLANNING.md`). Pure functions over text, so they run with or without
 * GitHub.
 *
 *   bun scripts/planner_answers.ts render  --file <adr.md>
 *   bun scripts/planner_answers.ts answers --file <adr.md> --event <event.json> --owner-id <n>
 *
 * `--event` is the payload of an `issue_comment` event plus `same_repo`, which says whether
 * the pull request head is a branch of the same repository. Comment text is data only.
 */
import { readFileSync } from "node:fs";

export const MAX_PER_ROUND = 5;
export const ANSWER_LINE = "/answer";

export interface Question {
  n: number;
  round: number;
  open: boolean;
  options: string[];
  recommendation: string | null;
  text: string;
}

export interface Parsed {
  questions: Question[];
  errors: string[];
}

/** Questions of every `## Questions` section. Any shape it cannot read is an error. */
export function parseQuestions(markdown: string): Parsed {
  const questions: Question[] = [];
  const errors: string[] = [];
  let round = 0;
  let inSection = false;
  let block: string[] = [];
  let fenced = false;

  const close = () => {
    if (block.length === 0) return;
    const n = Number(block[0].match(/^### Q(\d+)\./)![1]);
    const status = block.find((l) => /^Status:/.test(l))?.match(/^Status:\s*(open|answered)\s*$/)?.[1];
    const options = block.flatMap((l) => l.match(/^- ([A-Z]):/)?.[1] ?? []);
    const rec = block.map((l) => l.match(/^Recommendation:\s*\**\s*(yes|no|[A-Z])\b/)?.[1]).find(Boolean) ?? null;
    if (!status) errors.push(`Q${n}: no Status of open or answered`);
    if (status === "open" && !rec) errors.push(`Q${n}: open without a Recommendation`);
    if (status === "open" && rec && rec.length === 1 && !options.includes(rec)) {
      errors.push(`Q${n}: recommends ${rec}, which is not an option`);
    }
    if (questions.some((q) => q.n === n)) errors.push(`Q${n}: number used twice`);
    questions.push({ n, round, open: status === "open", options, recommendation: rec, text: block.join("\n").trimEnd() });
    block = [];
  };

  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (!fenced && /^## /.test(line)) {
      close();
      inSection = /^## Questions\b/.test(line);
      if (inSection) round += 1;
      continue;
    }
    if (!inSection) continue;
    if (!fenced && /^### /.test(line)) {
      close();
      if (/^### Q\d+\./.test(line)) block = [line];
      else errors.push(`round ${round}: heading that is not a question: ${line.slice(0, 40)}`);
      continue;
    }
    if (block.length > 0) block.push(line);
  }
  close();

  for (let r = 1; r <= round; r++) {
    const inRound = questions.filter((q) => q.round === r).length;
    if (inRound === 0) errors.push(`round ${r}: no question`);
    if (inRound > MAX_PER_ROUND) errors.push(`round ${r}: more than ${MAX_PER_ROUND} questions`);
  }
  return { questions, errors };
}

/** Body of the `Questions` artifact: the open questions, or null when none is open. */
export function renderQuestions(markdown: string): string | null {
  const { questions, errors } = parseQuestions(markdown);
  if (errors.length > 0) throw new Error(`unreadable question block: ${errors.join("; ")}`);
  const open = questions.filter((q) => q.open);
  if (open.length === 0) return null;
  const sample = open.map((q) => `${q.n} yes`).join("\n");
  return [
    "# Open questions",
    "",
    "Answer with a new comment on this pull request:",
    "",
    "```",
    ANSWER_LINE,
    sample,
    "```",
    "",
    ...open.map((q) => `${q.text}\n`),
  ].join("\n");
}

export interface CommentEvent {
  action?: string;
  same_repo?: boolean;
  comment?: {
    body?: string;
    user?: { id?: number };
    performed_via_github_app?: unknown;
  };
}

export type Answer =
  | { n: number; kind: "recommendation" | "option"; value: string }
  | { n: number; kind: "text"; value: string };

export type Result =
  | { rejected: string }
  | { accepted: Answer[]; unclear: { n: number; reason: string }[]; ignored: number[] };

/** Only a new `/answer` comment from the owner, typed outside any app, is read. */
export function parseAnswers(event: CommentEvent, questions: Question[], ownerId: number): Result {
  const comment = event.comment;
  if (event.action !== "created") return { rejected: "not a new comment" };
  if (event.same_repo !== true) return { rejected: "pull request from a fork or unknown head" };
  if (!Number.isInteger(ownerId) || ownerId <= 0 || comment?.user?.id !== ownerId) {
    return { rejected: "not the owner" };
  }
  if (comment.performed_via_github_app !== null && comment.performed_via_github_app !== undefined) {
    return { rejected: "posted through an app" };
  }
  const lines = (comment.body ?? "").split(/\r?\n/);
  if (lines[0]?.trim() !== ANSWER_LINE) return { rejected: `first line is not ${ANSWER_LINE}` };

  const given = new Map<number, string[]>();
  const twice = new Set<number>();
  let current: number | null = null;
  for (const line of lines.slice(1)) {
    const match = line.match(/^\s*(\d+)(?:[.):]\s*|\s+)(\S.*)$/);
    if (match) {
      current = Number(match[1]);
      if (given.has(current)) twice.add(current);
      given.set(current, [match[2].trim()]);
    } else if (current !== null && line.trim()) {
      given.get(current)!.push(line.trim());
    }
  }

  const accepted: Answer[] = [];
  const unclear: { n: number; reason: string }[] = [];
  const ignored: number[] = [];
  for (const [n, parts] of given) {
    const question = questions.find((q) => q.n === n && q.open);
    if (!question) {
      ignored.push(n);
      continue;
    }
    if (twice.has(n)) {
      unclear.push({ n, reason: "answered twice" });
      continue;
    }
    const value = parts.join("\n");
    const bare = value.replace(/[.!]+$/, "").trim();
    if (/^(yes|sim)$/i.test(bare)) {
      if (question.recommendation) accepted.push({ n, kind: "recommendation", value: question.recommendation });
      else unclear.push({ n, reason: "no recommendation to accept" });
    } else if (/^[A-Za-z]$/.test(bare)) {
      const letter = bare.toUpperCase();
      if (question.options.includes(letter)) accepted.push({ n, kind: "option", value: letter });
      else unclear.push({ n, reason: `no option ${letter}` });
    } else {
      accepted.push({ n, kind: "text", value });
    }
  }
  return { accepted, unclear, ignored };
}

function flag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

export function main(argv: string[]): number {
  try {
    const file = flag(argv, "--file");
    if (file && argv[0] === "render") {
      const body = renderQuestions(readFileSync(file, "utf8"));
      if (body !== null) console.log(body);
      return 0;
    }
    const eventFile = flag(argv, "--event");
    const ownerId = Number(flag(argv, "--owner-id"));
    if (file && eventFile && argv[0] === "answers") {
      const { questions, errors } = parseQuestions(readFileSync(file, "utf8"));
      if (errors.length > 0) throw new Error(`unreadable question block: ${errors.join("; ")}`);
      console.log(JSON.stringify(parseAnswers(JSON.parse(readFileSync(eventFile, "utf8")), questions, ownerId)));
      return 0;
    }
    console.error("usage: planner_answers.ts render --file <adr.md> | answers --file <adr.md> --event <json> --owner-id <n>");
    return 2;
  } catch (err) {
    console.error(`planner_answers: ${(err as Error).message}`);
    return 1;
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
