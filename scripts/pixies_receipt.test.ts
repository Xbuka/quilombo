import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Runs the pinned release itself: these are the receipt guarantees this repo depends on.
const SUPPORTED = (process.platform === "linux" && process.arch === "x64") || (process.platform === "darwin" && process.arch === "arm64");
const SCHEMA = JSON.parse(readFileSync(join(import.meta.dir, "../schemas/run_record.schema.json"), "utf8")) as {
  required: string[];
  properties: Record<string, unknown>;
};
const SHA = "0123456789abcdef0123456789abcdef01234567";

describe.skipIf(!SUPPORTED)("run_record/1 from the released pixies", () => {
  let dir = "";
  let pixies = "";

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "pixies-receipt-"));
    const install = Bun.spawnSync(["bash", join(import.meta.dir, "install_pixies.sh"), dir]);
    if (install.exitCode !== 0) throw new Error(install.stderr.toString());
    pixies = install.stdout.toString().trim();
  }, 180_000);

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
    for (const key of SCHEMA.required) expect(receipt).toHaveProperty(key);
    for (const key of Object.keys(receipt)) expect(Object.keys(SCHEMA.properties)).toContain(key);
    expect(receipt.record_id).toBe("run-0123456789ab-1");
    expect(receipt.verdict).toBe("fail");
  });

  test("writes nothing for a home path, a secret, a Bronze marker or a malformed SHA", () => {
    // Built from pieces so the secret scan does not flag this file.
    const cases: Array<[string, string?]> = [
      [["ls ", "/home", "/someone/x"].join("")],
      [["echo ", "ghp", "_", "a".repeat(30)].join("")],
      [["cat ~/", ".claude", "/x"].join("")],
      ["mise run test", "not-hex"],
    ];
    for (const [command, sha] of cases) {
      expect(record("refused.json", command, sha)).not.toBe(0);
      expect(existsSync(join(dir, "refused.json"))).toBe(false);
    }
  });
});
