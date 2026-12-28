import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { loadSchemaRegistry, validateDocument, validateGlossaryFile, validateRepos } from "./validate_adlc";

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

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
    expect(result.milestones).toBeGreaterThanOrEqual(1);
    expect(result.specs).toBeGreaterThanOrEqual(5);
    expect(result.tasks).toBeGreaterThanOrEqual(7);
  });

  test("rejects done milestone referencing unverified spec and accepts when verified", () => {
    const writeFixture = (delivery: string) => {
      const dir = mkdtempSync(join(tmpdir(), "boiuna-done-"));
      tempDirs.push(dir);
      const msDir = join(dir, "docs", "milestones");
      const spDir = join(dir, "docs", "specs");
      const tkDir = join(dir, "docs", "tasks");
      const { mkdirSync } = require("node:fs") as typeof import("node:fs");
      mkdirSync(msDir, { recursive: true });
      mkdirSync(spDir, { recursive: true });
      mkdirSync(tkDir, { recursive: true });
      writeFileSync(
        join(msDir, "alpha.yaml"),
        [
          "schema_version: milestone/1",
          "id: QUI-M-ALPHA",
          "version: alpha",
          "kind: capacity",
          "repo: quilombo",
          "scope: repo",
          "title: Done check",
          "objective: Test done guard.",
          "depends_on: []",
          "in_scope:",
          "  - Check",
          "out_of_scope:",
          "  - None",
          "exit_criteria:",
          "  - id: EC-1",
          "    statement: OK",
          "    metric: ok",
          '    threshold: "== 1"',
          "    proof: test",
          "nfr_tradeoffs:",
          "  improves:",
          "    - Integrity",
          "  degrades:",
          "    - None",
          "  mitigation: Fail closed",
          "specs:",
          "  - QUI-S-001",
          "status: done",
          'updated: "2026-12-28"',
        ].join("\n"),
        "utf8",
      );
      writeFileSync(
        join(spDir, "QUI-S-001.yaml"),
        [
          "schema_version: spec/1",
          "id: QUI-S-001",
          "repo: quilombo",
          "milestone: QUI-M-ALPHA",
          "title: Check spec",
          "why: Test done guard.",
          `delivery: ${delivery}`,
          "risk_class: low",
          "owner_only: false",
          "depends_on: []",
          "in_scope:",
          "  - Check",
          "out_of_scope:",
          "  - None",
          "anchors:",
          "  - path: scripts/validate_adlc.ts",
          "    symbol: validateRepos",
          "    kind: function",
          "verify_layers:",
          "  - unit",
          "acs:",
          "  - id: AC-1",
          "    layer: unit",
          "    statement: Passes",
          "    oracle: exit 0",
          "    recipe: bun test",
          '    threshold: "100%"',
          "tasks: []",
          'updated: "2026-12-28"',
        ].join("\n"),
        "utf8",
      );
      return dir;
    };

    const fail = validateRepos([writeFixture("draft")], SCHEMA_DIR);
    expect(fail.issues.some((i) => i.message.includes("references unverified spec 'QUI-S-001'"))).toBe(true);

    const pass = validateRepos([writeFixture("verified")], SCHEMA_DIR);
    expect(pass.issues).toEqual([]);
  });

  test("accepts LAG-S-001 cross-repo AST anchor and valid glossary/1", () => {
    const lagoSpec = {
      ...validSpec,
      id: "LAG-S-001",
      repo: "lago",
      milestone: "LAG-M-ALPHA",
      tasks: ["LAG-T-001-01"],
      anchors: [{ repo: "quilombo", path: "scripts/validate_adlc.ts", symbol: "validateRepos", kind: "function" }],
    };
    expect(validateDocument(lagoSpec, "spec.schema.json", registry)).toEqual([]);

    const glossary = {
      schema_version: "glossary/1",
      repo: "lago",
      updated: "2026-12-28",
      terms: [
        {
          term: "ADLC",
          definition: "Agentic Development Lifecycle from intent through learning.",
          owner_repo: "lago",
          aliases_forbidden: ["generic prompt loop"],
          example: "Every ADLC contract lives in Plane 1.",
        },
      ],
    };
    expect(validateDocument(glossary, "glossary.schema.json", registry)).toEqual([]);
  });

  test("rejects duplicate glossary terms and local home paths", () => {
    const dir = mkdtempSync(join(tmpdir(), "boiuna-glos-"));
    tempDirs.push(dir);
    const badFile = join(dir, "glossary.yaml");
    const homeBad = `${"/Users"}/dev/secret`;
    writeFileSync(
      badFile,
      [
        "schema_version: glossary/1",
        "repo: lago",
        'updated: "2026-12-28"',
        "terms:",
        "  - term: ACP",
        "    definition: Agent Control Plane",
        "    owner_repo: escarlate",
        "  - term: acp",
        `    definition: "Duplicate with ${homeBad}"`,
        "    owner_repo: escarlate",
      ].join("\n"),
      "utf8",
    );
    const issues = validateGlossaryFile(badFile, registry);
    expect(issues.some((i) => i.message.includes("duplicate glossary term"))).toBe(true);
    expect(issues.some((i) => i.message.includes("forbidden schema constraint"))).toBe(true);
  });
});
