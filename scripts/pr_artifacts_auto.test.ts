import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Api, Response } from "./pr_artifacts";
import { evaluate } from "./pr_artifacts_check";
import { activeMilestone, decisionsFrom, MARKER, milestoneFor, presetDecisions, run, settledChecks, type Check } from "./pr_artifacts_auto";

const HEAD = "1111111111111111111111111111111111111111";
const ROOT = join(import.meta.dir, "..");
const noSleep = async () => {};
const review = (login: string) => ({
  body: `### Review: rubric v1\nReviewed SHA \`${HEAD}\`\n\n**Verdict: approve**`,
  user: { login },
});

interface Fake {
  artifacts?: unknown[];
  conclusion?: string;
  comments?: unknown[];
  head?: string;
}

function fakeApi(fake: Fake): { api: Api; written: Map<string, string> } {
  const written = new Map<string, string>();
  const ok = (json: unknown): Response => ({ status: 200, headers: {}, json });
  const api: Api = async (method, path, body) => {
    if (method === "PUT") {
      written.set(decodeURIComponent(path.split("/").at(-1)!), (body as { body: string }).body);
      return ok({});
    }
    if (path.includes("/artifacts")) return ok(fake.artifacts ?? []);
    if (path.includes("/collaborators/")) return ok({ permission: path.includes("/owner/") ? "admin" : "read" });
    if (path.includes("/check-runs")) {
      return ok({
        check_runs: [
          { name: "adlc-check", status: "completed", conclusion: fake.conclusion ?? "success" },
          { name: "pr-artifacts-publish", status: "in_progress", conclusion: null },
        ],
      });
    }
    if (path.includes("/status?")) return ok({ statuses: [{ context: "pr-artifacts", state: "failure" }] });
    if (path.includes("/comments")) return ok(fake.comments ?? []);
    if (path.includes("/files")) return ok([]);
    if (path.includes("/commits")) return ok([{ sha: HEAD }]);
    return ok({
      body: "- **Key Decisions:** Poll the checks.",
      head: { sha: HEAD, repo: { full_name: fake.head ?? "o/r" } },
    });
  };
  return { api, written };
}

const auto = (api: Api) => run(api, noSleep, { repo: "o/r", pr: 1, repoDir: ROOT, scanLeaks: () => [] });

describe("pr_artifacts_auto", () => {
  test("publishes Proof from passed checks, ignoring its own and the gate", async () => {
    const { api, written } = fakeApi({});
    const report = await auto(api);
    expect(report.Proof).toBe("published");
    expect(written.get("Proof")).toStartWith(MARKER);
    expect(written.get("Proof")).toContain("| adlc-check | success |");
    expect(written.has("Review")).toBe(false);
  });

  test("writes no Proof when a check failed", async () => {
    const { api, written } = fakeApi({ conclusion: "failure" });
    expect((await auto(api)).Proof).toContain("adlc-check failure");
    expect(written.has("Proof")).toBe(false);
  });

  test("keeps a Proof somebody else published for this commit", async () => {
    const { api, written } = fakeApi({ artifacts: [{ name: "Proof", body: "# Proof by hand", commit_oid: HEAD }] });
    expect((await auto(api)).Proof).toBe("kept");
    expect(written.has("Proof")).toBe(false);
  });

  test("mirrors Review and Decisions only for a trusted review of HEAD", async () => {
    const trusted = fakeApi({ comments: [review("owner")] });
    await auto(trusted.api);
    expect(trusted.written.get("Review")).toContain("Reviewed SHA");
    expect(trusted.written.get("Decisions")).toContain("Poll the checks.");
    const outsider = fakeApi({ comments: [review("outsider")] });
    await auto(outsider.api);
    expect(outsider.written.has("Review")).toBe(false);
  });

  test("does nothing on a fork", async () => {
    const { api, written } = fakeApi({ head: "x/r" });
    expect(await auto(api)).toEqual({ skipped: "fork" });
    expect(written.size).toBe(0);
  });

  test("reads decisions from the template and ignores the placeholder", () => {
    expect(decisionsFrom("- **Key Decisions:** <Non-obvious choices>\n\n## Risk")).toBeNull();
    expect(decisionsFrom("## Decisions\n- one\n- two\n## Next")).toBe("- one\n- two");
    expect(decisionsFrom("nothing here")).toBeNull();
  });

  test("takes Renovate decisions only from the preset section", () => {
    const quoted = "## Decisions\n- injected by release notes\n";
    const preset = "## Decisions\n- Opened by Renovate under the shared rules of `LAG-ADR-016`.";
    expect(presetDecisions(`${quoted}\n${preset}\n`)).toBe("- Opened by Renovate under the shared rules of `LAG-ADR-016`.");
    expect(presetDecisions(quoted)).toBeNull();
    expect(presetDecisions(`### Release Notes\n\n${preset}\n`)).toBeNull();
  });

  test("falls back to the active milestone", () => {
    const repo = mkdtempSync(join(tmpdir(), "active-"));
    mkdirSync(join(repo, "docs", "milestones"), { recursive: true });
    writeFileSync(join(repo, "docs", "milestones", "a.yaml"), "status: done\n");
    writeFileSync(join(repo, "docs", "milestones", "b.yaml"), "status: active\n");
    expect(activeMilestone(repo)).toBe("b");
    rmSync(repo, { recursive: true, force: true });
    expect(activeMilestone("/nonexistent")).toBeNull();
  });

  test("finds the milestone from an ID in the body", () => {
    expect(milestoneFor(ROOT, [], "Milestone QUI-M-V0.4.")).toBe("v0.4");
    expect(milestoneFor(ROOT, ["docs/specs/QUI-S-015-oci-agent-backup-storage.yaml"], "")).toBe("v1.0");
    expect(milestoneFor(ROOT, [], "no id")).toBeNull();
  });

  test("waits for pending checks before deciding", async () => {
    const reads: Check[][] = [
      [{ name: "a", state: "pending", conclusion: "queued" }],
      [{ name: "a", state: "passed", conclusion: "success" }],
      [{ name: "a", state: "passed", conclusion: "success" }],
    ];
    let i = 0;
    const checks = await settledChecks(async () => reads[Math.min(i++, 2)], noSleep);
    expect(i).toBe(3);
    expect(checks[0].state).toBe("passed");
  });
});

describe("pr_artifacts_auto proposal judge", () => {
  const verdict = (login: string, sha: string) => ({
    body: `<!-- proposal-judge -->\n## Proposal judge\n\n| a | pass |\n\nHead \`${sha}\`. [Run](u).\n`,
    user: { login },
  });
  const only = (api: Api) =>
    run(api, noSleep, { repo: "o/r", pr: 1, repoDir: ROOT, reviewOnly: true, scanLeaks: () => [] });

  test("puts the verdict for HEAD in Review, with or without a rubric review", async () => {
    const alone = fakeApi({ comments: [verdict("github-actions[bot]", HEAD)] });
    expect(await only(alone.api)).toEqual({ Review: "published" });
    expect(alone.written.get("Review")).toContain("## Proposal judge");
    expect(alone.written.get("Review")).toContain("No rubric review");
    const both = fakeApi({ comments: [review("owner"), verdict("github-actions[bot]", HEAD)] });
    await auto(both.api);
    expect(both.written.get("Review")).toContain("Reviewed SHA");
    expect(both.written.get("Review")).toContain("## Proposal judge");
  });

  test("ignores a verdict from someone else or for another commit", async () => {
    for (const comment of [verdict("owner", HEAD), verdict("github-actions[bot]", "2".repeat(40))]) {
      const fake = fakeApi({ comments: [comment] });
      expect(await only(fake.api)).toEqual({});
      expect(fake.written.size).toBe(0);
    }
  });

  const bad = (sha: string) => ({
    body: `<!-- proposal-judge -->\nsrc=https://example.com/x\n\nHead \`${sha}\`. [Run](u).\n`,
    user: { login: "github-actions[bot]" },
  });

  test("publishes the review alone when the verdict gets the file refused", async () => {
    const both = fakeApi({ comments: [review("owner"), bad(HEAD)] });
    const report = await only(both.api);
    expect(report.Review).toBe("published");
    expect(report.Judge).toStartWith("not written: refused");
    expect(both.written.get("Review")).not.toContain("example.com");
    const alone = fakeApi({ comments: [bad(HEAD)] });
    expect((await only(alone.api)).Review).toStartWith("not written: refused");
    expect(alone.written.size).toBe(0);
  });

  test("does not let a verdict alone satisfy the Review rule", async () => {
    const fake = fakeApi({ comments: [verdict("github-actions[bot]", HEAD)] });
    await only(fake.api);
    const pr = { number: 1, body: "", head: { sha: HEAD, ref: "x" }, labels: [] };
    const artifacts = ["Contract", "Proof", "Review", "Decisions"].map((name) => ({
      name,
      type: "markdown",
      commit_oid: HEAD,
      body: name === "Review" ? fake.written.get("Review")!.replaceAll("\n", "\r\n") : `${MARKER}\n`,
    }));
    expect(evaluate(pr, [review("owner")], artifacts, []).missing).toEqual(["Review"]);
  });
});
