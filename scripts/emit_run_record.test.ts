import { describe, expect, test } from "bun:test";
import { emitRunRecord, validateRunRecord } from "./emit_run_record";

const SAMPLE_SHA = "16f95683b13e28b4aa3c1f8489318916859318a9";

describe("emit_run_record (run_record/1)", () => {
  test("emits a valid pass receipt matching schemas/run_record.schema.json", () => {
    const rec = emitRunRecord({
      repo: "quilombo",
      sha: SAMPLE_SHA,
      workflow: "ci",
      command: "mise run test",
      exitCode: 0,
      startedAt: "2026-12-28T22:00:00Z",
      finishedAt: "2026-12-28T22:00:04Z",
      latencyS: 4,
    });
    expect(rec.schema_version).toBe("run_record/1");
    expect(rec.record_id).toBe(`run-${SAMPLE_SHA.slice(0, 12)}-1`);
    expect(rec.verdict).toBe("pass");
    expect(validateRunRecord(rec)).toEqual([]);
  });

  test("marks non-zero exit code as fail deterministically", () => {
    const a = emitRunRecord({ repo: "tempo", sha: SAMPLE_SHA, command: "mise run check", exitCode: 2 });
    const b = emitRunRecord({ repo: "tempo", sha: SAMPLE_SHA, command: "mise run check", exitCode: 2 });
    expect(a.verdict).toBe("fail");
    expect(a.acceptance.sha256).toBe(b.acceptance.sha256);
    expect(validateRunRecord(a)).toEqual([]);
  });

  test("fails closed on home paths, Bronze markers, and secrets", () => {
    const fakeHome = ["", "Users", "example", "repo"].join("/");
    const fakeTok = ["ghp", "Z".repeat(24)].join("_");
    expect(() =>
      emitRunRecord({ repo: "quilombo", sha: SAMPLE_SHA, command: `ls ${fakeHome}`, exitCode: 0 }),
    ).toThrow(/home path/);
    expect(() =>
      emitRunRecord({
        repo: "quilombo",
        sha: SAMPLE_SHA,
        command: "cat opencode.db",
        exitCode: 0,
      }),
    ).toThrow(/opencode\.db/);
    expect(() =>
      emitRunRecord({
        repo: "quilombo",
        sha: SAMPLE_SHA,
        command: `curl ${fakeTok}`,
        exitCode: 0,
      }),
    ).toThrow(/secret pattern/);
  });

  test("rejects malformed SHA and unexpected properties", () => {
    expect(() =>
      emitRunRecord({ repo: "quilombo", sha: "not-hex", command: "mise run test", exitCode: 0 }),
    ).toThrow(/invalid sha/);
    const bad = {
      ...emitRunRecord({ repo: "quilombo", sha: SAMPLE_SHA, command: "mise run test", exitCode: 0 }),
      extra: true,
    };
    expect(validateRunRecord(bad)).toContain("unexpected property 'extra'");
  });
});
