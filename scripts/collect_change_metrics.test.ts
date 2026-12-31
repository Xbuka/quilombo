import { describe, expect, test } from "bun:test";
import {
  accessChecker,
  collectChangeMetrics,
  MARKER,
  mergedPulls,
  parseMarker,
  renderReport,
  retry,
  type MergedPull,
} from "./collect_change_metrics";

const usage = {
  schema_version: "change_usage/1",
  agent: "claude",
  owner_asks: 1,
  tokens_in: 100,
  tokens_out: 20,
  usd: null,
  quota_units: 500,
  quota_kind: "subscription",
};
const marker = (v: object) => `${MARKER}\n\`\`\`json\n${JSON.stringify(v)}\n\`\`\`\n`;
const pull = (number: number, extra: Partial<MergedPull> = {}): MergedPull => ({
  repo: "lago",
  number,
  labels: [],
  reviews: [],
  comments: [],
  ...extra,
});
const writers = (_repo: string, author: string) => (author === "owner" ? true : author === "ghost" ? null : false);
const window = { since: "2026-12-23T00:00:00.000Z", until: "2026-12-30T00:00:00.000Z" };

describe("collect_change_metrics", () => {
  test("a change without a marker is unmeasured, never zero", () => {
    const { all } = collectChangeMetrics(["lago"], [pull(1, { labels: ["needs-owner"] })], writers);
    expect(all.changes).toBe(1);
    for (const value of [all.usd, all.tokens_in, all.tokens_out, all.owner_interventions]) {
      expect(value).toEqual({ value: null, measured: 0 });
    }
    expect(all.quota).toEqual({});
  });

  test("never sums quota kinds and counts interventions from marker, reviews and label", () => {
    const local = { ...usage, owner_asks: 0, usd: 0, quota_units: 7, quota_kind: "local_zero" };
    const { all } = collectChangeMetrics(
      ["lago"],
      [
        pull(1, {
          comments: [{ author: "owner", body: marker(usage) }],
          labels: ["needs-owner"],
          reviews: [
            { state: "CHANGES_REQUESTED", bot: false, author: "owner" },
            { state: "CHANGES_REQUESTED", bot: false, author: "outsider" },
            { state: "CHANGES_REQUESTED", bot: true, author: "owner" },
            { state: "APPROVED", bot: false, author: "owner" },
          ],
        }),
        pull(2, { comments: [{ author: "owner", body: marker(local) }] }),
      ],
      writers,
    );
    expect(all.quota).toEqual({
      subscription: { value: 500, measured: 1 },
      local_zero: { value: 7, measured: 1 },
    });
    expect(all.usd).toEqual({ value: 0, measured: 1 });
    expect(all.owner_interventions).toEqual({ value: 3, measured: 2 });
  });

  test("ignores a marker from an author without write access and carries no comment text", () => {
    const hostile = { ...usage, agent: "INJECTED-TEXT", usd: 999 };
    const metrics = collectChangeMetrics(
      ["lago"],
      [
        pull(1, {
          comments: [
            { author: "owner", body: marker({ ...usage, usd: 1.5 }) },
            { author: "outsider", body: marker(hostile) },
            { author: "ghost", body: marker(hostile) },
          ],
        }),
      ],
      writers,
    );
    expect(metrics.all.usd).toEqual({ value: 1.5, measured: 1 });
    expect(metrics.unverified).toBe(1);
    expect(renderReport(metrics, window)).not.toContain("INJECTED-TEXT");
  });

  test("rejects markers that do not match change_usage/1", () => {
    expect(parseMarker(marker(usage))).not.toBeNull();
    for (const bad of [
      { ...usage, note: "free text" },
      { ...usage, usd: -1 },
      { ...usage, owner_asks: 1.5 },
      { ...usage, quota_kind: null },
      { ...usage, quota_kind: "other" },
    ]) {
      expect(parseMarker(marker(bad))).toBeNull();
    }
    expect(parseMarker(`quoted: ${marker(usage)}`)).toBeNull();
    expect(parseMarker(`${MARKER}\n\`\`\`json\nnot json\n\`\`\``)).toBeNull();
  });

  test("lists a merged pull request once, and only from the default branch", () => {
    const row = (number: number, ref: string) => ({
      number,
      merged_at: "2026-12-29T00:00:00Z",
      updated_at: "2026-12-29T00:00:00Z",
      labels: [],
      base: { ref, repo: { default_branch: "main" } },
    });
    const first = Array.from({ length: 100 }, (_, i) => row(i + 1, i === 1 ? "feat/x" : "main"));
    const get = (path: string) => {
      if (!path.includes("state=closed")) return [];
      return path.endsWith("page=1") ? first : [row(100, "main")];
    };
    const found = mergedPulls("o", "lago", window.since, window.until, get);
    expect(found.length).toBe(99);
    expect(new Set(found.map((p) => p.number)).size).toBe(99);
  });

  test("a strict run fails when access cannot be checked", () => {
    const failing = (status: number) => () => {
      throw new Error(`gh: HTTP ${status}`);
    };
    expect(accessChecker("o", true, failing(404))("lago", "a")).toBe(false);
    expect(accessChecker("o", false, failing(403))("lago", "a")).toBeNull();
    expect(() => accessChecker("o", true, failing(403))("lago", "a")).toThrow();
  });

  test("retries a server error or a rate limit, and nothing else", () => {
    const failing = (message: string, times: number) => {
      let calls = 0;
      return () => {
        calls += 1;
        if (calls <= times) throw new Error(message);
        return calls;
      };
    };
    const noWait = () => {};
    expect(retry(failing("HTTP 502", 2), noWait)).toBe(3);
    expect(retry(failing("API rate limit exceeded", 1), noWait)).toBe(2);
    expect(() => retry(failing("HTTP 502", 4), noWait)).toThrow();
    expect(() => retry(failing("HTTP 404", 1), noWait)).toThrow();
  });

  test("the report lists every repo, also one with no merged change", () => {
    const report = renderReport(collectChangeMetrics(["lago", "paje"], [pull(1)], writers), window);
    expect(report).toContain("| `lago` | 1 | missing (0/1)");
    expect(report).toContain("| `paje` | 0 | missing (0/0)");
  });
});
