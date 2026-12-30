import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply, check, recordAnswers, type Context } from "./planner_apply";

const ADR = "docs/adr/ADR-099-x.md";
const SPEC = "docs/specs/LAG-S-099-x.yaml";
const q = (n: number, status: string, extra = "") => `### Q${n}. T\nStatus: ${status}\n${extra}\nRecommendation: **yes**.\n`;
const OLD = `---\nstatus: proposed\n---\n# ADR\n\n## Questions (round 1)\n\n${q(1, "open")}\n${q(2, "open")}`;
const context: Context = {
  adr_path: ADR,
  answers: { accepted: [{ n: 1, kind: "recommendation", value: "yes" }], unclear: [], ignored: [], unparsed: 0 },
  comment_url: "https://github.com/o/r/pull/1#issuecomment-1",
};
const answered = OLD.replace(q(1, "open"), q(1, "answered", "Answer: no, the model says."));
const dirs: string[] = [];

function checkout(): string {
  const dir = mkdtempSync(join(tmpdir(), "planner-"));
  dirs.push(dir);
  mkdirSync(join(dir, "docs/adr"), { recursive: true });
  mkdirSync(join(dir, "docs/specs"), { recursive: true });
  writeFileSync(join(dir, ADR), OLD);
  writeFileSync(join(dir, SPEC), "delivery: draft\nrisk_class: high\n");
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("planner_apply", () => {
  test("writes the answered ADR", () => {
    const dir = checkout();
    expect(apply(dir, context, [{ path: ADR, content: answered }])).toEqual([]);
    const written = readFileSync(join(dir, ADR), "utf8");
    expect(written).toContain(`Answer: yes (the recommendation). [Comment](${context.comment_url})`);
    expect(written).not.toContain("the model says");
  });

  test.each([
    ["a workflow", [{ path: ".github/workflows/x.yml", content: "" }]],
    ["the intent", [{ path: "docs/intent.md", content: "" }]],
    ["traversal", [{ path: "docs/research/../../AGENTS.md", content: "" }]],
    ["the research index", [{ path: "docs/research/README.md", content: "" }]],
    ["the spec", [{ path: ADR, content: answered }, { path: SPEC, content: "delivery: approved\n" }]],
    ["a research note", [{ path: ADR, content: answered }, { path: "docs/research/topic.md", content: "n" }]],
    ["text after the frontmatter mark", [{ path: ADR, content: answered.replace("proposed\n---", "proposed\n---x\nstatus: accepted\n---") }]],
    ["text continuing the answer", [{ path: ADR, content: OLD.replace(q(1, "open"), q(1, "answered", "Answer: x\nmore of it")) }]],
    ["two answer lines", [{ path: ADR, content: OLD.replace(q(1, "open"), q(1, "answered", "Answer: x\n\nAnswer: y")) }]],
    ["no answer line", [{ path: ADR, content: OLD.replace(q(1, "open"), q(1, "answered")) }]],
    ["a decoy heading", [{ path: ADR, content: answered.replace("# ADR\n", `# ADR\n\n## Context\n\n${q(1, "answered", "Answer: x.")}\n`) }]],
    ["a lost answer", [{ path: "docs/research/topic.md", content: "n" }]],
    ["an unrecorded answer", [{ path: ADR, content: OLD }]],
    ["a rewritten title", [{ path: ADR, content: answered.replace("### Q1. T", "### Q1. Other") }]],
    ["an accepted ADR", [{ path: ADR, content: OLD.replace("proposed", "accepted") }]],
    ["an unanswered question closed", [{ path: ADR, content: OLD.replace(q(2, "open"), q(2, "answered")) }]],
    ["a removed question", [{ path: ADR, content: OLD.replace(q(2, "open"), "") }]],
    ["a reused number", [{ path: ADR, content: `${OLD}\n## Questions (round 2)\n\n${q(2, "open")}` }]],
    ["a credential", [{ path: ADR, content: `${answered}\nsk-ant-${"a".repeat(20)}\n` }]],
    ["a huge file", [{ path: "docs/research/big.md", content: "x".repeat(200_000) }]],
    ["nothing", []],
  ])("refuses %s and writes nothing", (_name, files) => {
    const dir = checkout();
    expect(apply(dir, context, files).length).toBeGreaterThan(0);
    expect(readFileSync(join(dir, ADR), "utf8")).toBe(OLD);
  });

  test("keeps the owner's free text, escaped", () => {
    const text: Context = { ...context, answers: { accepted: [{ n: 1, kind: "text", value: "p95 < 10 ms [x]" }], unclear: [], ignored: [], unparsed: 0 } };
    expect(recordAnswers(answered, text)).toContain("Answer: p95 &#60; 10 ms &#91;x&#93;. [Comment]");
  });

  test("refuses to write through a symbolic link", () => {
    const dir = checkout();
    rmSync(join(dir, "docs/adr"), { recursive: true });
    mkdirSync(join(dir, ".github"));
    symlinkSync("../.github", join(dir, "docs/adr"));
    expect(check(dir, context, [{ path: ADR, content: answered }])).toContain(`symbolic link: ${ADR}`);
  });

  test("an unclear question is kept as replaced and asked again", () => {
    const dir = checkout();
    const unclear: Context = { ...context, answers: { accepted: [], unclear: [{ n: 2, reason: "x" }], ignored: [], unparsed: 0 } };
    const replaced = OLD.replace(q(2, "open"), q(2, "replaced"));
    const next = `${replaced}\n## Questions (round 2)\n\n${q(3, "open")}`;
    expect(check(dir, unclear, [{ path: ADR, content: next }])).toEqual([]);
    expect(check(dir, unclear, [{ path: ADR, content: replaced }])).toEqual(["each unclear answer needs a new question"]);
    expect(check(dir, unclear, [{ path: ADR, content: OLD.replace(q(2, "open"), "") }])).toContain("Q2: removed");
  });
});
