import { describe, expect, test } from "bun:test";
import { type Artifact, type Comment, type Commit, type Pr, check, evaluate } from "./pr_artifacts_check";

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

describe("pr_artifacts_check Option A evaluation", () => {
  test("fails upfront when Contract or mandatory HEAD-pinned Proof is missing before review", () => {
    const missingBoth = evaluate(
      { ...makePr("chore/docs"), files: [{ filename: "docs/specs/QUI-S-004.yaml" }] },
      [],
      [],
      COMMITS,
    );
    expect(missingBoth.state).toBe("failure");
    expect(missingBoth.missing).toEqual(["Contract", "Proof"]);

    const staleProof = evaluate(
      { ...makePr("feat/alpha"), files: [{ filename: "docs/milestones/alpha.yaml" }] },
      [],
      [
        { name: "Contract", type: "generic", commit_oid: null },
        { name: "Proof", type: "generic", commit_oid: OLD },
      ],
      COMMITS,
    );
    expect(staleProof.state).toBe("failure");
    expect(staleProof.missing).toEqual(["Proof"]);
  });

  test("returns pending on feat/alpha with Contract and HEAD-pinned Proof before review", () => {
    const artifacts: Artifact[] = [
      { name: "Contract", type: "generic", commit_oid: null },
      { name: "Proof", type: "generic", commit_oid: HEAD },
    ];
    const res = evaluate(
      { ...makePr("feat/alpha"), files: [{ filename: "docs/milestones/alpha.yaml" }] },
      [],
      artifacts,
      COMMITS,
    );
    expect(res.state).toBe("pending");
    expect(res.missing).toEqual([]);
  });

  test("requires Review, Decisions on HEAD, and Bench A-B on bench or perf labels", () => {
    const baseArtifacts: Artifact[] = [
      { name: "Contract", type: "generic", commit_oid: null },
      { name: "Proof", type: "generic", commit_oid: HEAD },
    ];
    const fail = evaluate(makePr("feat/alpha", ["perf"]), REVIEW_COMMENT, baseArtifacts, COMMITS);
    expect(fail.state).toBe("failure");
    expect(fail.missing).toEqual(["Bench A-B", "Review", "Decisions"]);

    const full: Artifact[] = [
      ...baseArtifacts,
      { name: "Bench A-B", type: "embedded_html", commit_oid: HEAD },
      { name: "Review", type: "generic", commit_oid: HEAD },
      { name: "Decisions", type: "generic", commit_oid: HEAD },
    ];
    const ok = evaluate(makePr("feat/alpha", ["perf"]), REVIEW_COMMENT, full, COMMITS);
    expect(ok.state).toBe("success");
    expect(ok.missing).toEqual([]);
  });

  test("succeeds with nothing applicable for plain chore PR without review", () => {
    const res = evaluate({ ...makePr("chore/typo"), files: [{ filename: "README.md" }] }, [], [], COMMITS);
    expect(res.state).toBe("success");
    expect(res.description).toBe("nothing applies yet");
  });
});

describe("pr_artifacts_check review trust", () => {
  const rubric = (login: string) => ({ body: `### Review: rubric v1\nReviewed SHA \`${HEAD}\``, user: { login } });
  const get = (comments: unknown[], lookup: () => unknown) => async (path: string) => {
    if (path.startsWith("collaborators/")) return lookup();
    if (path.includes("/comments")) return comments;
    if (path.includes("/files") || path.includes("/artifacts") || path.includes("/commits")) return [];
    return makePr("chore/x");
  };

  test("ignores a rubric-shaped comment from someone without write access", async () => {
    const { result } = await check(get([rubric("outsider")], () => ({ permission: "read" })), 1);
    expect(result.state).toBe("success");
  });

  test("requires Review and Decisions for a review by someone with write access or claude[bot]", async () => {
    for (const login of ["owner", "claude[bot]"]) {
      const { result } = await check(get([rubric(login)], () => ({ permission: "admin" })), 1);
      expect(result.missing).toEqual(["Review", "Decisions"]);
    }
  });

  test("treats 404 as no access and fails on any other lookup error", async () => {
    const fail = (status: number) => () => {
      throw Object.assign(new Error("x"), { status });
    };
    expect((await check(get([rubric("ghost")], fail(404)), 1)).result.state).toBe("success");
    await expect(check(get([rubric("owner")], fail(500)), 1)).rejects.toThrow();
  });
});
