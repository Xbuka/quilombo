import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { Api, Response } from "./pr_artifacts";
import { decisionsFrom, MARKER, milestoneFor, run, settledChecks, type Check } from "./pr_artifacts_auto";

const HEAD = "1111111111111111111111111111111111111111";
const ROOT = join(import.meta.dir, "..");
const noSleep = async () => {};
const review = (login: string) => ({
  body: `### Review: rubric v1\nReviewed SHA \`${HEAD}\``,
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
