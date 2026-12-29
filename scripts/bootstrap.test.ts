import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { bootstrap } from "./bootstrap";
import type { BootstrapOptions } from "./bootstrap/templates";
import { validateRepos } from "./validate_adlc";

const dirs: string[] = [];
const temp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "bootstrap-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const ROOT = dirname(dirname(import.meta.path));
const base: BootstrapOptions = {
  name: "sample-service",
  prefix: "SMP",
  mode: "greenfield",
  improves: "Onboarding time",
  degrades: "One more repository",
  mitigation: "Shared reusable workflows",
  quilomboRef: "a".repeat(40),
  date: "2026-12-29",
};

const run = (cmd: string[], cwd: string) => Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
const gitleaks = Bun.which("gitleaks");

describe("bootstrap", () => {
  const modes: BootstrapOptions[] = [base, { ...base, mode: "legacy", sot: "linkage", tracker: "Jira" }];

  for (const options of modes) {
    test(`${options.mode} skeleton validates in under 15 minutes`, () => {
      const out = temp();
      const result = bootstrap(options, out);
      expect(result.onboarding_minutes).toBeLessThan(15);
      expect(validateRepos([out], join(ROOT, "schemas")).issues).toEqual([]);
      for (const file of result.files) {
        expect(readFileSync(join(out, file), "utf8")).not.toContain("/Users/");
      }
    });

    test.skipIf(!gitleaks)(`${options.mode} skeleton has no leaks`, () => {
      const out = temp();
      bootstrap(options, out);
      const scan = run([gitleaks!, "detect", "--no-git", "--source", ".", "--config", ".gitleaks.toml", "--no-banner", "--redact"], out);
      expect(scan.exitCode).toBe(0);
    });
  }

  test("generated service tests pass", () => {
    const out = temp();
    bootstrap(base, out);
    expect(run([process.execPath, "test"], out).exitCode).toBe(0);
  });

  test("legacy mode records the source of truth and ships no service", () => {
    const out = temp();
    const { files } = bootstrap({ ...base, mode: "legacy", sot: "external", tracker: "ServiceNow" }, out);
    expect(readFileSync(join(out, "docs/legacy_sot.yaml"), "utf8")).toContain("mode: external");
    expect(files).not.toContain("src/server.ts");
  });

  test("fails closed on bad input", () => {
    for (const bad of [
      { name: "Bad Name" },
      { prefix: "QUI" },
      { mode: "legacy" as const },
      { improves: " " },
      { quilomboRef: "main" },
      { improves: "see server:8080" },
    ]) {
      expect(() => bootstrap({ ...base, ...bad }, temp())).toThrow();
    }
  });

  test("refuses a non-empty target", () => {
    const out = temp();
    writeFileSync(join(out, "keep.txt"), "keep");
    expect(() => bootstrap(base, out)).toThrow("must be empty");
  });

  test("a project declaration cannot reuse platform names", () => {
    const out = temp();
    mkdirSync(join(out, "docs"));
    writeFileSync(join(out, "docs/adlc_project.yaml"), "schema_version: adlc_project/1\nrepo: tempo\nid_prefix: TEM\n");
    expect(validateRepos([out], join(ROOT, "schemas")).issues).toHaveLength(1);
  });
});
