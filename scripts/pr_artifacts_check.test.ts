import { describe, expect, test } from "bun:test";
import { type Artifact, type Comment, type Commit, type Pr, evaluate } from "./pr_artifacts_check";

const HEAD = "1111111111111111111111111111111111111111";
const OLD = "2222222222222222222222222222222222222222";
const COMMITS: Commit[] = [
  { sha: HEAD, commit: { author: { name: "dev", email: "dev@example.org" }, message: "feat: alpha" } },
  { sha: OLD, commit: { author: { name: "dev", email: "dev@example.org" }, message: "chore: init" } },
];
const REVIEW_COMMENT: Comment[] = [
  { body: `## Review: rubric v1\n\nReviewed SHA \`${HEAD}\`` },
];

function makePr(ref: string, labels: string[] = []): Pr {
  return { number: 1, body: "PR body", head: { sha: HEAD, ref }, labels: labels.map((name) => ({ name })) };
}

describe("pr_artifacts_check evaluation", () => {
  test("fails when contract YAML changes without Intent", () => {
    const res = evaluate(
      { ...makePr("chore/docs"), files: [{ filename: "docs/specs/QUI-S-003.yaml" }] },
      [],
      [],
      COMMITS,
    );
    expect(res.state).toBe("failure");
    expect(res.missing).toEqual(["Intent"]);
  });

  test("returns pending on feat/alpha with Intent before review comment", () => {
    const artifacts: Artifact[] = [{ name: "Intent", type: "generic", commit_oid: null }];
    const res = evaluate(
      { ...makePr("feat/alpha"), files: [{ filename: "docs/milestones/alpha.yaml" }] },
      [],
      artifacts,
      COMMITS,
    );
    expect(res.state).toBe("pending");
    expect(res.missing).toEqual([]);
  });

  test("requires Verification, Review, Fixes and decisions, and Bench A-B when labeled", () => {
    const partial: Artifact[] = [
      { name: "Intent", type: "generic", commit_oid: null },
      { name: "Verification", type: "generic", commit_oid: OLD },
    ];
    const fail = evaluate(makePr("feat/alpha", ["bench"]), REVIEW_COMMENT, partial, COMMITS);
    expect(fail.state).toBe("failure");
    expect(fail.missing).toEqual(["Bench A-B", "Review", "Fixes and decisions"]);

    const full: Artifact[] = [
      ...partial,
      { name: "Bench A-B", type: "embedded_html", commit_oid: HEAD },
      { name: "Review", type: "generic", commit_oid: HEAD },
      { name: "Fixes and decisions", type: "generic", commit_oid: HEAD },
    ];
    const ok = evaluate(makePr("feat/alpha", ["bench"]), REVIEW_COMMENT, full, COMMITS);
    expect(ok.state).toBe("success");
    expect(ok.missing).toEqual([]);
  });

  test("succeeds with nothing applicable for plain chore PR without review", () => {
    const res = evaluate({ ...makePr("chore/typo"), files: [{ filename: "README.md" }] }, [], [], COMMITS);
    expect(res.state).toBe("success");
    expect(res.description).toBe("nothing applies yet");
  });
});
