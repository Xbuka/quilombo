import { describe, expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { loadSchemaRegistry, validateDocument, validateRepos } from "./validate_adlc";

const SCHEMA_DIR = join(dirname(dirname(import.meta.path)), "schemas");
const registry = loadSchemaRegistry(SCHEMA_DIR);

const validSpec = {
  schema_version: "spec/1",
  id: "CHA-S-099",
  repo: "chapeleira",
  app: "indio",
  milestone: "CHA-M-ALPHA",
  title: "Sample valid spec",
  why: "Verify positive schema validation path.",
  delivery: "draft",
  risk_class: "low",
  owner_only: false,
  depends_on: [],
  in_scope: ["Validate AST anchor contract"],
  out_of_scope: ["Live execution state in Git"],
  anchors: [{ path: "crates/hkit-cli/src/run_record.rs", symbol: "run_run_record", kind: "function" }],
  verify_layers: ["unit", "schema"],
  acs: [{ id: "AC-1", layer: "schema", statement: "Rejects line numbers", oracle: "exit 1", recipe: "bun test", threshold: "100%" }],
  tasks: ["CHA-T-099-01"],
  updated: "2026-12-28",
};

const validTask = {
  schema_version: "task/1",
  id: "CHA-T-099-01",
  spec: "CHA-S-099",
  milestone: "CHA-M-ALPHA",
  repo: "chapeleira",
  title: "Sample valid task",
  objective: "Verify positive task schema path.",
  executor_hint: "local",
  acs: ["AC-1"],
  anchors: [{ path: "crates/hkit-cli/src/run_record.rs", symbol: "run_run_record", kind: "function" }],
  touch: ["crates/hkit-cli/src/run_record.rs"],
  tests_frozen: [],
  verify_commands: ["cargo test -p hkit-cli run_record_tests"],
  done_when: "All assertions pass.",
  max_diff_lines: 120,
  updated: "2026-12-28",
};

describe("validate_adlc fail-closed rules", () => {
  test("accepts valid spec/1 and task/1 documents", () => {
    expect(validateDocument(validSpec, "spec.schema.json", registry)).toEqual([]);
    expect(validateDocument(validTask, "task.schema.json", registry)).toEqual([]);
  });

  test("rejects live running state in spec/1", () => {
    const issues = validateDocument({ ...validSpec, delivery: "running" }, "spec.schema.json", registry);
    expect(issues.length).toBeGreaterThan(0);
  });

  test("rejects line-number anchors (:42 and #L10)", () => {
    const colon = validateDocument(
      { ...validSpec, anchors: [{ path: "src/lib.rs:42", symbol: "foo", kind: "function" }] },
      "spec.schema.json",
      registry,
    );
    const hash = validateDocument(
      { ...validSpec, anchors: [{ path: "src/lib.rs#L10", symbol: "foo", kind: "function" }] },
      "spec.schema.json",
      registry,
    );
    expect(colon.length).toBeGreaterThan(0);
    expect(hash.length).toBeGreaterThan(0);
  });

  test("rejects local home paths and unexpected keys", () => {
    const home = validateDocument({ ...validTask, touch: ["/Users/dev/secret.rs"] }, "task.schema.json", registry);
    const extra = validateDocument({ ...validTask, claimed_by: "agent-a" }, "task.schema.json", registry);
    expect(home.length).toBeGreaterThan(0);
    expect(extra.length).toBeGreaterThan(0);
  });

  test("validates quilombo repository contracts cleanly", () => {
    const result = validateRepos([dirname(SCHEMA_DIR)], SCHEMA_DIR);
    expect(result.issues).toEqual([]);
    expect(result.milestones).toBeGreaterThanOrEqual(7);
    expect(result.specs).toBeGreaterThanOrEqual(2);
    expect(result.tasks).toBeGreaterThanOrEqual(3);
  });
});
