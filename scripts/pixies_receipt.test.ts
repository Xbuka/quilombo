import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSchemaRegistry, validateDocument } from "./validate_adlc";

// Runs the pinned release itself: these are the receipt guarantees this repo depends on.
// On a platform with no released binary the suite fails, so it never passes without asserting.
const SCHEMA_DIR = join(import.meta.dir, "../schemas");

/** Full schema validation of a receipt, nested objects included. */
function schemaIssues(receipt: unknown): string[] {
  const registry = loadSchemaRegistry(SCHEMA_DIR);
  const schema = JSON.parse(readFileSync(join(SCHEMA_DIR, "run_record.schema.json"), "utf8"));
  registry.byId.set("run_record.schema.json", schema);
  return validateDocument(receipt, "run_record.schema.json" as "spec.schema.json", registry).map((i) => `${i.path}: ${i.message}`);
}
const SHA = "0123456789abcdef0123456789abcdef01234567";

describe("run_record/1 from the released pixies", () => {
  let dir = "";
  let pixies = "";

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "pixies-receipt-"));
    const install = Bun.spawnSync(["bash", join(import.meta.dir, "install_pixies.sh"), dir]);
    if (install.exitCode !== 0) {
      rmSync(dir, { recursive: true, force: true });
      throw new Error(install.stderr.toString());
    }
    pixies = install.stdout.toString().trim();
  }, 600_000);

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function record(out: string, command: string, sha = SHA, exitCode = 0): number {
    return Bun.spawnSync([
      pixies, "run-record", "--repo", dir, "--repo-name", "quilombo", "--sha", sha, "--workflow", "ci",
      "--agent", "github-actions", "--acceptance", command, "--exit-code", String(exitCode), "--out", join(dir, out),
    ]).exitCode;
  }

  test("writes a receipt that matches the schema and marks a failed command", () => {
    expect(record("ok.json", "mise run test", SHA, 2)).toBe(0);
    const receipt = JSON.parse(readFileSync(join(dir, "ok.json"), "utf8")) as Record<string, unknown>;
    expect(schemaIssues(receipt)).toEqual([]);
    // The validator must be able to fail, at the top level and inside a nested object.
    expect(schemaIssues({ ...receipt, extra: true })).not.toEqual([]);
    expect(schemaIssues({ ...receipt, acceptance: { command: "x", exit_code: 0, sha256: "nope" } })).not.toEqual([]);
    expect(receipt.record_id).toBe("run-0123456789ab-1");
    expect(receipt.verdict).toBe("fail");
  });

  test("writes nothing for a home path, a secret, a Bronze marker or a malformed SHA", () => {
    // Built from pieces so the secret scan does not flag this file.
    const cases: Array<[string, string?]> = [
      [["ls ", "/home", "/someone/x"].join("")],
      [["ls ", "/Users", "/someone/x"].join("")],
      [["echo ", "-----BEGIN ", "PRIVATE KEY", "-----"].join("")],
      [["echo ", "ghp", "_", "a".repeat(30)].join("")],
      // Bronze markers alone, so a home-path refusal cannot stand in for them.
      [["cat ", ".claude", "/x"].join("")],
      [["cat ", "opencode", ".db"].join("")],
      ["mise run test", "not-hex"],
    ];
    for (const [command, sha] of cases) {
      expect(record("refused.json", command, sha)).not.toBe(0);
      expect(existsSync(join(dir, "refused.json"))).toBe(false);
    }
  });
});
