import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply, check, type Context } from "./planner_apply";

const ADR = "docs/adr/ADR-099-x.md";
const SPEC = "docs/specs/LAG-S-099-x.yaml";
const q = (n: number, status: string, extra = "") => `### Q${n}. T\nStatus: ${status}\n${extra}\nRecommendation: **yes**.\n`;
const OLD = `---\nstatus: proposed\n---\n# ADR\n\n## Questions (round 1)\n\n${q(1, "open")}\n${q(2, "open")}`;
const context: Context = {
  adr_path: ADR,
  spec_path: SPEC,
  answers: { accepted: [{ n: 1, kind: "recommendation", value: "yes" }], unclear: [], ignored: [] },
};
const answered = OLD.replace(q(1, "open"), q(1, "answered", "Answer: yes."));
const dirs: string[] = [];

function checkout(): string {
  const dir = mkdtempSync(join(tmpdir(), "planner-"));
  dirs.push(dir);
  mkdirSync(join(dir, "docs/adr"), { recursive: true });
  mkdirSync(join(dir, "docs/specs"), { recursive: true });
  writeFileSync(join(dir, ADR), OLD);
  writeFileSync(join(dir, SPEC), "delivery: draft\n");
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("planner_apply", () => {
  test("writes the answered ADR, the spec and a research note", () => {
    const dir = checkout();
    const files = [
      { path: ADR, content: answered },
      { path: SPEC, content: "delivery: draft\nnote: x\n" },
      { path: "docs/research/topic.md", content: "note\n" },
    ];
    expect(apply(dir, context, files)).toEqual([]);
    expect(readFileSync(join(dir, ADR), "utf8")).toBe(answered);
  });

  test.each([
    ["a workflow", [{ path: ".github/workflows/x.yml", content: "" }]],
    ["the intent", [{ path: "docs/intent.md", content: "" }]],
    ["traversal", [{ path: "docs/research/../../AGENTS.md", content: "" }]],
    ["the research index", [{ path: "docs/research/README.md", content: "" }]],
    ["an approval", [{ path: SPEC, content: "delivery: approved\n" }]],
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

  test("refuses to write through a symbolic link", () => {
    const dir = checkout();
    mkdirSync(join(dir, ".github"));
    symlinkSync("../.github", join(dir, "docs/research"));
    expect(check(dir, context, [{ path: "docs/research/x.md", content: "y" }])).toEqual(["symbolic link: docs/research/x.md"]);
  });

  test("an unclear question may be replaced by a new one", () => {
    const dir = checkout();
    const unclear: Context = { ...context, answers: { accepted: [], unclear: [{ n: 2, reason: "x" }], ignored: [] } };
    const next = `${OLD.replace(q(2, "open"), "")}\n## Questions (round 2)\n\n${q(3, "open")}`;
    expect(check(dir, unclear, [{ path: ADR, content: next }])).toEqual([]);
  });
});
