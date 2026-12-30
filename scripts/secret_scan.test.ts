import { afterEach, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const ROOT = dirname(dirname(import.meta.path));
const SCRIPT = join(ROOT, "hooks", "secret-scan.sh");
const gitleaks = Bun.which("gitleaks");

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "secret-scan-"));
  dirs.push(dir);
  Bun.spawnSync(["git", "init", "-q", dir]);
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  Bun.spawnSync(["git", "-C", dir, "add", "-A"]);
  return dir;
}

const scan = (mode: string, cwd: string): number =>
  Bun.spawnSync(["sh", SCRIPT, mode], { cwd, stdout: "pipe", stderr: "pipe" }).exitCode;

// Built at run time so this file never holds something the scanner reports.
const fakeHost = ["nas", "lan"].join(".");

describe.skipIf(!gitleaks && !process.env.CI)("secret-scan.sh", () => {
  for (const mode of ["staged", "tree"]) {
    test(`${mode}: passes a clean repo`, () => {
      expect(scan(mode, repo({ "a.txt": "hello\n" }))).toBe(0);
    });

    test(`${mode}: blocks a homelab hostname`, () => {
      expect(scan(mode, repo({ "a.txt": `host = ${fakeHost}\n` }))).not.toBe(0);
    });
  }

  test("blocks a repo whose rules copy drifted", () => {
    const dir = repo({ ".gitleaks.toml": "[extend]\nuseDefault = true\n" });
    expect(scan("tree", dir)).not.toBe(0);
    copyFileSync(join(ROOT, ".gitleaks.toml"), join(dir, ".gitleaks.toml"));
    expect(scan("tree", dir)).toBe(0);
  });

  test("staged: forced colour and a -diff attribute do not hide a leak", () => {
    const dir = repo({ "a.txt": `host = ${fakeHost}\n`, ".gitattributes": "*.txt -diff\n" });
    Bun.spawnSync(["git", "-C", dir, "config", "color.ui", "always"]);
    expect(scan("staged", dir)).not.toBe(0);
  });

  test("staged: scans the index, not the working copy", () => {
    const dir = repo({ "a.txt": `host = ${fakeHost}\n` });
    writeFileSync(join(dir, "a.txt"), "clean\n");
    expect(scan("staged", dir)).not.toBe(0);
  });

  test("blocks a tracked file under an ignored directory name", () => {
    const dir = repo({});
    mkdirSync(join(dir, "deps"));
    writeFileSync(join(dir, "deps", "a.txt"), "hello\n");
    Bun.spawnSync(["git", "-C", dir, "add", "-f", "deps/a.txt"]);
    expect(scan("tree", dir)).not.toBe(0);
  });

  test("allows a sha256 digest and still blocks the same value under a key name", () => {
    const digest = "3f9a1c7e5b2d8046".repeat(4);
    expect(scan("tree", repo({ "m.json": `{\n  "tiktoken_model_sha256": "${digest}",\n  "n": 1\n}\n` }))).toBe(0);
    expect(scan("tree", repo({ "m.json": `{ "api_${"key"}": "${digest}" }\n` }))).not.toBe(0);
  });

  test("rejects an unknown mode", () => {
    expect(scan("nope", repo({}))).not.toBe(0);
  });
});
