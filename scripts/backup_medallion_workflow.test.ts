// Guards for the hosted Medallion workflow in a public repository (tempo TEM-S-013).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const text = readFileSync(join(import.meta.dir, "../.github/workflows/backup-medallion.yml"), "utf-8");
const workflow = Bun.YAML.parse(text) as {
  on: Record<string, unknown>;
  jobs: Record<string, { if: string; steps: { uses?: string; run?: string }[] }>;
};
const job = workflow.jobs.medallion ?? { if: "", steps: [] };
const script = job.steps.map((s) => s.run ?? "").join("\n");

test("has the medallion job", () => {
  expect(workflow.jobs.medallion).toBeDefined();
  expect(job.steps.length).toBeGreaterThan(0);
});

test("runs only on schedule and dispatch", () => {
  expect(Object.keys(workflow.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
  expect(Object.keys(workflow.jobs)).toEqual(["medallion"]);
});

test("is gated to main and off until turned on", () => {
  expect(job.if.split("&&").map((c) => c.trim())).toContain("github.ref == 'refs/heads/main'");
  expect(job.if).toContain("vars.BACKUP_MEDALLION_ENABLED == 'true'");
  expect(job.if).not.toContain("||");
});

test("publishes aggregate counts and no file", () => {
  expect(job.steps.filter((s) => /upload-artifact|actions\/cache/.test(s.uses ?? ""))).toEqual([]);
  expect(script).toContain('keys = ("conservation_ok", "ingested", "silver", "quarantine", "gold_real_run_records")');
});

test("fails on broken conservation or no valid run record", () => {
  expect(script).toContain('if not summary["conservation_ok"] or summary["gold_real_run_records"] == 0:');
});

// Any step can print: a change to the workflow, actions and environment included, is read before this hash moves.
// To recompute after reading the change:
//   bun -e 'console.log(new Bun.CryptoHasher("sha256").update(JSON.stringify(Bun.YAML.parse(await Bun.file(".github/workflows/backup-medallion.yml").text()))).digest("hex"))'
test("runs only the reviewed job, which prints counts", () => {
  expect(new Bun.CryptoHasher("sha256").update(JSON.stringify(workflow)).digest("hex")).toBe("aa22a3a4a0ded4356e4e49d6e8c0d6544ad3bb8acc46ac6bc09b7a868dc93cb7");
  expect(script).toContain('> "$WORK/medallion.log" 2>&1');
});
