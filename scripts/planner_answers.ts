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
  status: string;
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
  let fence = "";

  // Each block line, with whether it sits inside a code fence.
  let lines: { line: string; code: boolean }[] = [];

  const close = () => {
    if (lines.length === 0) return;
    const block = lines.map((l) => l.line);
    const plain = lines.filter((l) => !l.code).map((l) => l.line);
    const n = Number(block[0].match(/^### Q(\d+)\./)![1]);
    const statuses = plain.filter((l) => /^Status:/.test(l));
    const status = statuses.length === 1 ? statuses[0].match(/^Status:\s*(open|answered|replaced)\s*$/)?.[1] : undefined;
    const options = plain.flatMap((l) => l.match(/^- ([A-Z]):/)?.[1] ?? []);
    const recs = plain.filter((l) => /^Recommendation:/.test(l));
    const found = recs.length === 1 ? recs[0].match(/^Recommendation:\s*(?:\*\*(yes|no|[A-Z])\*\*|(yes|no|[A-Z])(?=\s*$|[.,;:]))/) : null;
    const rec = found?.[1] ?? found?.[2] ?? null;
    if (recs.length > 1) errors.push(`Q${n}: more than one Recommendation`);
    if (!status) errors.push(`Q${n}: needs one Status of open, answered or replaced`);
    if (status === "answered" && !plain.some((l) => /^Answer:\s*\S/.test(l))) errors.push(`Q${n}: answered without an Answer`);
    if (status === "open" && !rec) errors.push(`Q${n}: open without a Recommendation`);
    if (status === "open" && rec && rec.length === 1 && !options.includes(rec)) {
      errors.push(`Q${n}: recommends ${rec}, which is not an option`);
    }
    if (questions.some((q) => q.n === n)) errors.push(`Q${n}: number used twice`);
    questions.push({ n, round, open: status === "open", status: status ?? "", options, recommendation: rec, text: block.join("\n").trimEnd() });
    lines = [];
  };

  for (const line of markdown.split(/\r?\n/)) {
    const mark = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    const code = fence !== "" || (mark !== null && !(mark[1][0] === "`" && mark[2].includes("`")));
    if (mark) {
      // CommonMark: a backtick fence cannot have a backtick after it, that is inline code.
      if (fence === "" && !(mark[1][0] === "`" && mark[2].includes("`"))) fence = mark[1];
      else if (mark[1][0] === fence[0] && mark[1].length >= fence.length && mark[2].trim() === "") fence = "";
    }
    if (!code && /^##? /.test(line)) {
      close();
      inSection = /^## Questions\b/.test(line);
      if (inSection) round += 1;
      continue;
    }
    if (!inSection) continue;
    if (!code && /^### /.test(line)) {
      close();
      if (/^### Q\d+\./.test(line)) lines = [{ line, code }];
      else errors.push(`round ${round}: heading that is not a question: ${line.slice(0, 40)}`);
      continue;
    }
    if (lines.length > 0) lines.push({ line, code });
  }
  close();
  if (fence !== "") errors.push("unclosed code fence");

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
  const sample = open.map((q) => `${q.n} ${q.recommendation === "no" ? "no" : "yes"}`).join("\n");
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
  | { accepted: Answer[]; unclear: { n: number; reason: string }[]; ignored: number[]; unparsed: number };

/** Only a new `/answer` comment from the owner, typed outside any app, is read. */
export function parseAnswers(event: CommentEvent, questions: Question[], ownerId: number): Result {
  const comment = event.comment;
  if (event.action !== "created") return { rejected: "not a new comment" };
  if (event.same_repo !== true) return { rejected: "pull request from a fork or unknown head" };
  if (!Number.isInteger(ownerId) || ownerId <= 0 || comment?.user?.id !== ownerId) {
    return { rejected: "not the owner" };
  }
  // Fail closed: a payload without the field says nothing about the app.
  if (comment.performed_via_github_app !== null) {
    return { rejected: "posted through an app" };
  }
  const lines = (comment.body ?? "").split(/\r?\n/);
  if (lines[0]?.trim() !== ANSWER_LINE) return { rejected: `first line is not ${ANSWER_LINE}` };

  const given = new Map<number, string[]>();
  const twice = new Set<number>();
  let current: number | null = null;
  let unparsed = 0;
  for (const line of lines.slice(1)) {
    // A space after the number is required, so "1.5 seconds" or "14:30" never count as numbers.
    const match = line.match(/^\s*(\d+)([.):]\s+|\s+)(\S.*)$/);
    const number = match ? Number(match[1]) : null;
    // A bare number that is no question continues the answer before it ("10 ms please").
    const listed = match !== null && /^[.):]/.test(match[2]);
    if (match && (current === null || listed || questions.some((q) => q.n === number))) {
      current = number!;
      if (given.has(current)) twice.add(current);
      given.set(current, [match[3].trim()]);
    } else if (current !== null && line.trim()) {
      given.get(current)!.push(line.trim());
    } else if (line.trim()) {
      unparsed += 1;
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
    const bare = value.replace(/[*_`]/g, "").replace(/^-\s*/, "").replace(/[.!)]+$/, "").trim();
    if (/^(yes|sim)$/i.test(bare)) {
      if (question.recommendation === "no") unclear.push({ n, reason: "yes to a recommendation of no" });
      else if (question.recommendation) accepted.push({ n, kind: "recommendation", value: question.recommendation });
      else unclear.push({ n, reason: "no recommendation to accept" });
    } else if (bare === "") {
      unclear.push({ n, reason: "empty answer" });
    } else if (question.recommendation === "no" && /^(no|não|nao)$/i.test(bare)) {
      accepted.push({ n, kind: "recommendation", value: "no" });
    } else if (/^[A-Za-z]$/.test(bare)) {
      const letter = bare.toUpperCase();
      if (question.options.includes(letter)) accepted.push({ n, kind: "option", value: letter });
      else unclear.push({ n, reason: `no option ${letter}` });
    } else {
      accepted.push({ n, kind: "text", value });
    }
  }
  return { accepted, unclear, ignored, unparsed };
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
      if (!Number.isInteger(ownerId) || ownerId <= 0) throw new Error("--owner-id must be a positive number");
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
