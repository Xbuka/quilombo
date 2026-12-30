import { describe, expect, test } from "bun:test";
import { trustedReviews, type Artifact, type Comment, type Commit, type Pr, check, evaluate, ownerApproved, pauses } from "./pr_artifacts_check";

const HEAD = "1111111111111111111111111111111111111111";
const OLD = "2222222222222222222222222222222222222222";
const COMMITS: Commit[] = [
  { sha: HEAD, commit: { author: { name: "dev", email: "dev@example.org" }, message: "feat: alpha" } },
  { sha: OLD, commit: { author: { name: "dev", email: "dev@example.org" }, message: "chore: init" } },
];
const REVIEW_COMMENT: Comment[] = [
  { body: `## Review: rubric v1\n\nReviewed SHA \`${HEAD}\`\n\n**Verdict: approve**` },
];

function makePr(ref: string, labels: string[] = []): Pr {
  return { number: 1, body: "PR body", head: { sha: HEAD, ref }, labels: labels.map((name) => ({ name })) };
}

const BASE: Artifact[] = [
  { name: "Contract", type: "generic", commit_oid: null },
  { name: "Proof", type: "generic", commit_oid: HEAD },
];
const FULL: Artifact[] = [
  ...BASE,
  { name: "Review", type: "generic", commit_oid: HEAD },
  { name: "Decisions", type: "generic", commit_oid: HEAD },
];

describe("pr_artifacts_check evaluation", () => {
  test("is never successful on any branch while one of the four is missing for HEAD", () => {
    for (const ref of ["chore/typo", "renovate/x", "feat/alpha"]) {
      expect(evaluate(makePr(ref), [], [], COMMITS).missing).toEqual(["Contract", "Proof"]);
      expect(evaluate(makePr(ref), [], BASE, COMMITS).state).toBe("pending");
      expect(evaluate(makePr(ref), REVIEW_COMMENT, BASE, COMMITS).missing).toEqual(["Review", "Decisions"]);
      expect(evaluate(makePr(ref), REVIEW_COMMENT, FULL, COMMITS).state).toBe("success");
    }
    const stale = [BASE[0], { name: "Proof", type: "generic", commit_oid: OLD }];
    expect(evaluate(makePr("x"), [], stale, COMMITS).missing).toEqual(["Proof"]);
  });

  test("requires Bench A-B on bench or perf labels", () => {
    expect(evaluate(makePr("x", ["perf"]), REVIEW_COMMENT, FULL, COMMITS).missing).toEqual(["Bench A-B"]);
    const bench = [...FULL, { name: "Bench A-B", type: "embedded_html", commit_oid: OLD }];
    expect(evaluate(makePr("x", ["perf"]), REVIEW_COMMENT, bench, COMMITS).state).toBe("success");
  });

  test("fails on a review that does not approve, and on the latest one", () => {
    const blocking = {
      body: `### Review: rubric v1\nReviewed SHA \`${HEAD}\`\n\n**Verdict: changes requested**`,
      user: { login: "a" },
    };
    expect(evaluate(makePr("x"), [blocking], FULL, COMMITS).state).toBe("failure");
    expect(evaluate(makePr("x"), [...REVIEW_COMMENT, blocking], FULL, COMMITS).state).toBe("failure");
    const approve = (login: string) => ({ ...REVIEW_COMMENT[0], user: { login } });
    expect(evaluate(makePr("x"), [blocking, approve("a")], FULL, COMMITS).state).toBe("success");
    expect(evaluate(makePr("x"), [blocking, approve("b")], FULL, COMMITS).state).toBe("failure");
  });

  test("reads the reviewer app's verdict without the rubric header", () => {
    const auto = (verdict: string, sha = HEAD, login = "boiuna-reviewer[bot]") => ({
      body: `<!-- auto-review -->\n### Automated review: not an approval\nCommit \`${sha}\`\n\n**Verdict: ${verdict}**\n`,
      user: { login },
    });
    const owner = { ownerApproved: true };
    expect(evaluate(makePr("x"), [auto("needs the owner")], FULL, COMMITS).state).toBe("failure");
    expect(evaluate(makePr("x"), [auto("needs the owner")], FULL, COMMITS, owner).state).toBe("success");
    expect(evaluate(makePr("x"), [...REVIEW_COMMENT, auto("changes requested")], FULL, COMMITS, owner).state).toBe("failure");
    const later = { ...REVIEW_COMMENT[0], user: { login: "claude[bot]" } };
    expect(evaluate(makePr("x"), [auto("needs the owner"), later], FULL, COMMITS).state).toBe("failure");
    for (const ignored of [auto("needs the owner", OLD), auto("needs the owner", HEAD, "someone")]) {
      expect(evaluate(makePr("x"), [ignored], FULL, COMMITS, owner).state).toBe("pending");
    }
  });

  test("keeps needs-owner red until the owner approved HEAD", () => {
    const pr = makePr("x", ["needs-owner"]);
    expect(evaluate(pr, REVIEW_COMMENT, FULL, COMMITS).state).toBe("failure");
    expect(evaluate(pr, REVIEW_COMMENT, FULL, COMMITS, { ownerApproved: true }).state).toBe("success");
    const by = (login: string, state: string, commit_id = HEAD) => ({ state, commit_id, user: { login } });
    expect(ownerApproved(HEAD, [by("EduardoShibukawa", "APPROVED")])).toBe(true);
    expect(ownerApproved(HEAD, [by("EduardoShibukawa", "APPROVED", OLD)])).toBe(false);
    expect(ownerApproved(HEAD, [by("someone", "APPROVED")])).toBe(false);
    expect(
      ownerApproved(HEAD, [by("EduardoShibukawa", "APPROVED"), by("EduardoShibukawa", "CHANGES_REQUESTED")]),
    ).toBe(false);
  });

  test("keeps update PRs red while the intent is paused", () => {
    expect(evaluate(makePr("renovate/x"), REVIEW_COMMENT, FULL, COMMITS, { paused: true }).state).toBe("failure");
    expect(evaluate(makePr("x", ["dependencies"]), REVIEW_COMMENT, FULL, COMMITS, { paused: true }).state).toBe("failure");
    expect(evaluate(makePr("x"), REVIEW_COMMENT, FULL, COMMITS, { paused: true }).state).toBe("success");
    expect(pauses("---\nrepo: lago\npause: true\n---\n")).toBe(true);
    expect(pauses("---\npause: false\n---\npause: true\n")).toBe(false);
    expect(pauses("---\npause: true # incident\n---\n")).toBe(true);
    expect(() => pauses("no frontmatter")).toThrow();
    expect(() => pauses('---\npause: "true"\n---\n')).toThrow();
  });
});

describe("pr_artifacts_check review trust", () => {
  test("ignores a review an app posted in an owner's name", async () => {
    const review = (performed_via_github_app: unknown) => ({
      body: `### Review: rubric v1\nReviewed SHA \`${HEAD}\`\n**Verdict: approve**`,
      user: { login: "EduardoShibukawa" },
      performed_via_github_app,
    });
    const canPush = async () => true;
    expect(await trustedReviews(HEAD, [review({ slug: "claude" })], canPush, "boiuna-author[bot]")).toEqual([]);
    expect(await trustedReviews(HEAD, [review(null)], canPush, "boiuna-author[bot]")).toHaveLength(1);
  });

  const rubric = (login: string) => ({
    body: `### Review: rubric v1\nReviewed SHA \`${HEAD}\`\n**Verdict: approve**`,
    user: { login },
  });
  const get = (comments: unknown[], lookup: () => unknown) => async (path: string) => {
    if (path.startsWith("collaborators/")) return lookup();
    if (path.includes("/comments")) return comments;
    if (/\/(reviews|artifacts|commits)/.test(path)) return [];
    return makePr("chore/x");
  };

  test("ignores a rubric-shaped comment from someone without write access", async () => {
    const { result } = await check(get([rubric("outsider")], () => ({ permission: "read" })), 1);
    expect(result.missing).toEqual(["Contract", "Proof"]);
  });

  test("requires Review and Decisions for a review by someone with write access or claude[bot]", async () => {
    for (const login of ["owner", "claude[bot]", "boiuna-reviewer[bot]"]) {
      const { result } = await check(get([rubric(login)], () => ({ permission: "admin" })), 1);
      expect(result.missing).toEqual(["Contract", "Proof", "Review", "Decisions"]);
    }
  });

  test("checks an update PR without an intent source", async () => {
    const update = async (path: string) =>
      path === "pulls/1" ? makePr("renovate/x") : get([], () => ({}))(path);
    expect((await check(update, 1)).result.missing).toEqual(["Contract", "Proof"]);
  });

  test("ignores the PR author's own review", async () => {
    const own = async (path: string) => {
      const res = await get([rubric("owner")], () => ({ permission: "admin" }))(path);
      return path === "pulls/1" ? { ...(res as Pr), user: { login: "owner" } } : res;
    };
    expect((await check(own, 1)).result.missing).toEqual(["Contract", "Proof"]);
  });

  test("treats 404 as no access and fails on any other lookup error", async () => {
    const fail = (status: number) => () => {
      throw Object.assign(new Error("x"), { status });
    };
    expect((await check(get([rubric("ghost")], fail(404)), 1)).result.missing).toEqual(["Contract", "Proof"]);
    await expect(check(get([rubric("owner")], fail(500)), 1)).rejects.toThrow();
  });
});
