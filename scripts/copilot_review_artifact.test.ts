import { describe, expect, test } from "bun:test";
import {
  COPILOT_REVIEWER_LOGIN,
  COPILOT_SECTION_HEADING,
  captureCopilotReview,
  foldCopilotReview,
} from "./copilot_review_artifact";
import type { Api, Response } from "./pr_artifacts";

const ok = (json: unknown): Response => ({ status: 200, headers: {}, json });
const noSleep = async () => {};
const HEAD = "a".repeat(40);

describe("foldCopilotReview", () => {
  test("creates a Review wrapper when existing body is empty", () => {
    const out = foldCopilotReview(null, {
      pr: 42,
      reviewer: COPILOT_REVIEWER_LOGIN,
      state: "COMMENTED",
      submittedAt: "2026-12-28T10:00:00Z",
      body: "Looks clean overall.",
      comments: [{ path: "scripts/status.ts", body: "Consider handling empty lists." }],
    });
    expect(out).toContain("# Review — PR #42");
    expect(out).toContain(COPILOT_SECTION_HEADING);
    expect(out).toContain("`scripts/status.ts`: Consider handling empty lists.");
  });

  test("appends to existing Review and replaces idempotently on repeat review", () => {
    const base = "# Review\n\n## Bugs Pass\n- None.\n\n## Compliance Pass\n- Clean.\n";
    const first = foldCopilotReview(base, {
      pr: 7,
      reviewer: COPILOT_REVIEWER_LOGIN,
      state: "COMMENTED",
      submittedAt: "2026-12-28T10:00:00Z",
      body: "First pass summary.",
      comments: [],
    });
    expect(first).toContain("## Bugs Pass");
    expect(first).toContain("First pass summary.");

    const second = foldCopilotReview(first, {
      pr: 7,
      reviewer: COPILOT_REVIEWER_LOGIN,
      state: "APPROVED",
      submittedAt: "2026-12-28T11:00:00Z",
      body: "Second pass summary.",
      comments: [{ path: "README.md", body: "Typo fixed." }],
    });
    expect(second).toContain("## Bugs Pass");
    expect(second).not.toContain("First pass summary.");
    expect(second).toContain("Second pass summary.");
    expect(second.split(COPILOT_SECTION_HEADING).length - 1).toBe(1);
  });

  test("sanitizes local home paths in Copilot review text", () => {
    const syntheticHome = `/${"Users"}/alice/project`;
    const out = foldCopilotReview("# Review\n", {
      pr: 8,
      reviewer: COPILOT_REVIEWER_LOGIN,
      state: "COMMENTED",
      submittedAt: "2026-12-28T10:00:00Z",
      body: `Check ${syntheticHome}/file.ts`,
      comments: [],
    });
    expect(out).not.toContain(syntheticHome);
    expect(out).toContain("<home>/project/file.ts");
  });
});

describe("captureCopilotReview", () => {
  test("skips non-Copilot reviewers without calling GitHub API", async () => {
    let calls = 0;
    const api: Api = async () => {
      calls += 1;
      return ok({});
    };
    const res = await captureCopilotReview(api, noSleep, {
      repo: "Xbuka/quilombo",
      pr: 4,
      sha: HEAD,
      reviewer: "human-reviewer",
      scanLeaks: () => [],
    });
    expect(res.skipped).toBe(true);
    expect(calls).toBe(0);
  });

  test("fetches Copilot review, folds into existing Review, and publishes", async () => {
    let uploaded: Record<string, unknown> | null = null;
    const api: Api = async (method, path, body) => {
      if (method === "GET" && path.includes("/reviews?")) {
        return ok([
          {
            id: 99,
            user: { login: COPILOT_REVIEWER_LOGIN },
            state: "COMMENTED",
            body: "Advisory note.",
            submitted_at: "2026-12-28T12:00:00Z",
          },
        ]);
      }
      if (method === "GET" && path.includes("/reviews/99/comments")) {
        return ok([{ path: ".github/workflows/ci.yml", body: "Pin SHA." }]);
      }
      if (method === "GET" && path.endsWith("/artifacts")) {
        return ok([{ name: "Review", body: "# Review\n\n## Security Pass\n- Clean.\n" }]);
      }
      if (method === "GET" && path.endsWith("/pulls/4")) {
        return ok({ head: { sha: HEAD } });
      }
      if (method === "GET" && path.includes("/pulls/4/commits")) {
        return ok([{ sha: HEAD }]);
      }
      if (method === "PUT" && path.endsWith("/artifacts/Review")) {
        uploaded = body as Record<string, unknown>;
        return ok({ id: 123, name: "Review", commit_oid: HEAD });
      }
      throw new Error(`unexpected ${method} ${path}`);
    };
    const res = await captureCopilotReview(api, noSleep, {
      repo: "Xbuka/quilombo",
      pr: 4,
      sha: HEAD,
      scanLeaks: () => [],
    });
    expect(res.skipped).toBe(false);
    expect(uploaded).not.toBeNull();
    expect(String(uploaded?.body)).toContain("## Security Pass");
    expect(String(uploaded?.body)).toContain(COPILOT_SECTION_HEADING);
    expect(String(uploaded?.body)).toContain("Pin SHA.");
    expect(uploaded?.commit_oid).toBe(HEAD);
  });
});
