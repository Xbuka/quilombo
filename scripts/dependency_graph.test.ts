import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { affected, buildGraph, forbidden, main, renderMermaid, REPOS, type Edge, type Graph } from "./dependency_graph";

const temp: string[] = [];
afterEach(() => temp.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

const commits = Object.fromEntries(REPOS.map((r, i) => [r, String(i + 1).repeat(40)]));

const FLOWS = `
schema_version: graph_flows/1
calls:
  - kind: calls
    from: { anchor: { repo: escarlate, path: apps/a/lib/a.ex, symbol: A, kind: module }, node: apps/a }
    to: { anchor: { repo: chapeleira, path: crates/cli/src/main.rs, symbol: main, kind: function }, node: crates/cli }
flows:
  - id: gate
    title: The gate blocks
    parts:
      - { anchor: { repo: escarlate, path: apps/a/lib/a.ex, symbol: A, kind: module }, node: apps/a }
      - { anchor: { repo: quilombo, path: scripts/gate.ts, symbol: gate, kind: function } }
    tests:
      - { anchor: { repo: quilombo, path: scripts/gate.test.ts, symbol: gate, kind: test } }
  - id: untested
    title: No test yet
    parts: [{ anchor: { repo: paje, path: src/x.ts, symbol: x, kind: function } }]
    tests: []
`;

const ORG: Record<string, string> = {
  "lago/docs/graph/flows.yaml": FLOWS,
  "lago/schemas/spec.schema.json": "{}",
  "quilombo/schemas/spec.schema.json": "{}",
  "lago/docs/specs/LAG-S-001.yaml": "id: LAG-S-001\ndepends_on: []\n",
  "quilombo/docs/specs/QUI-S-001.yaml": "id: QUI-S-001\ndepends_on: [LAG-S-001]\n",
  "quilombo/scripts/gate.ts": 'import { x } from "./util";\nexport function gate() {}\n',
  "quilombo/scripts/util.ts": "export const x = 1;\n",
  "quilombo/scripts/gate.test.ts": "// gate\n",
  "quilombo/infra/github/variables.tf": 'variable "repos" {\n  default = {\n    paje = {\n    }\n  }\n}\n',
  "lago/.github/workflows/ci.yml": `
jobs:
  check:
    steps:
      - uses: actions/checkout@abc
        with: { repository: Xbuka/quilombo, path: tools }
      - run: bun tools/scripts/gate.ts
  reuse:
    uses: Xbuka/quilombo/.github/workflows/reusable.yml@abc
`,
  "quilombo/.github/workflows/reusable.yml": "jobs: {}\n",
  "chapeleira/crates/cli/Cargo.toml": '[dependencies]\ncore = { path = "../core" }\n',
  "chapeleira/crates/cli/src/main.rs": "fn main() {}\n",
  "chapeleira/crates/core/Cargo.toml": "[package]\n",
  "escarlate/apps/a/mix.exs": 'defmodule M do\n  {:b, path: "../b"}\nend\n',
  "escarlate/apps/b/mix.exs": "defmodule B do end\n",
  "escarlate/apps/a/lib/a.ex": "defmodule A do end\n",
  "paje/src/x.ts": "export function x() {}\n",
  "paje/pkg/a/package.json": '{ "dependencies": { "b": "file:../b" } }',
  "paje/pkg/b/package.json": "{}",
  "tempo/README.md": "",
  "capoeira/README.md": "",
};

function org(changes: Record<string, string | null> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "graph-"));
  temp.push(root);
  for (const repo of REPOS) mkdirSync(join(root, repo), { recursive: true });
  for (const [path, text] of Object.entries({ ...ORG, ...changes })) {
    if (text === null) continue;
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const key = (e: Edge) => `${e.source} ${e.from} ${e.kind} ${e.to}`;
const G = "component:quilombo/scripts/gate.ts";

describe("generator", () => {
  test("finds exactly the edges of the fixture organization, the same bytes twice", () => {
    const root = org();
    const { graph, missing } = buildGraph(root, commits);
    expect(missing).toEqual([]);
    expect(graph.edges.map(key).sort()).toEqual(
      [
        "extracted component:chapeleira/crates/cli builds_on component:chapeleira/crates/core",
        "extracted component:escarlate/apps/a builds_on component:escarlate/apps/b",
        "extracted component:paje/pkg/a builds_on component:paje/pkg/b",
        `extracted ${G} builds_on component:quilombo/scripts/util.ts`,
        "extracted contract:quilombo/docs/specs/QUI-S-001.yaml builds_on contract:lago/docs/specs/LAG-S-001.yaml",
        "extracted contract:quilombo/schemas/spec.schema.json builds_on contract:lago/schemas/spec.schema.json",
        "extracted infrastructure:quilombo/infra/github provisions repo:paje",
        `extracted pipeline:lago/.github/workflows/ci.yml builds_on ${G}`,
        "extracted pipeline:lago/.github/workflows/ci.yml pins pipeline:quilombo/.github/workflows/reusable.yml",
        "extracted pipeline:lago/.github/workflows/ci.yml pins repo:quilombo",
        "declared component:escarlate/apps/a calls component:chapeleira/crates/cli",
        "declared component:escarlate/apps/a part_of flow:gate",
        `declared ${G} part_of flow:gate`,
        "declared component:paje/src/x.ts part_of flow:untested",
        "declared flow:gate verified_by test:quilombo/scripts/gate.test.ts",
      ].sort(),
    );
    expect(JSON.stringify(buildGraph(root, commits).graph)).toBe(JSON.stringify(graph));
    expect(renderMermaid(graph)).toContain("escarlate -->|calls| chapeleira");
  });

  test("a symlink is never followed", () => {
    const root = org({ "escarlate/apps/a/lib/a.ex": null });
    writeFileSync(join(root, "outside.ex"), "defmodule A do end\n");
    mkdirSync(join(root, "escarlate/apps/a/lib"), { recursive: true });
    symlinkSync(join(root, "outside.ex"), join(root, "escarlate/apps/a/lib/a.ex"));
    expect(buildGraph(root, commits).missing).toEqual(["escarlate/apps/a/lib/a.ex A"]);
  });

  test("a symlinked checkout is refused", () => {
    const root = org();
    rmSync(join(root, "tempo"), { recursive: true });
    symlinkSync(join(root, "paje"), join(root, "tempo"));
    expect(() => buildGraph(root, commits)).toThrow("missing checkout: tempo");
  });

  test("a job that runs a Python or Rust script builds on it", () => {
    const root = org({
      "tempo/.github/workflows/s.yml": "jobs:\n  a:\n    steps:\n      - run: python scripts/a.py && cargo script scripts/b.rs\n",
      "tempo/scripts/a.py": "",
      "tempo/scripts/b.rs": "",
    });
    const edges = buildGraph(root, commits).graph.edges.map(key);
    for (const f of ["a.py", "b.rs"])
      expect(edges).toContain(`extracted pipeline:tempo/.github/workflows/s.yml builds_on component:tempo/scripts/${f}`);
  });

  test("generate exits non-zero on a missing anchor and writes nothing", () => {
    const root = org({ "paje/src/x.ts": "export function renamed() {}\n" });
    for (const repo of REPOS) {
      const git = (...a: string[]) => Bun.spawnSync(["git", "-C", join(root, repo), ...a]);
      git("init", "-q");
      git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "c");
    }
    expect(main(["generate", "--root", root, "--out", join(root, "out")])).toBe(1);
    expect(Bun.file(join(root, "out", "platform.json")).size).toBe(0);
  });

  test("affected refuses a main graph that is empty or not a graph", () => {
    const root = org();
    for (const repo of REPOS) {
      const git = (...a: string[]) => Bun.spawnSync(["git", "-C", join(root, repo), ...a]);
      git("init", "-q");
      git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "c");
    }
    writeFileSync(join(root, "main.json"), "{}");
    const args = ["affected", "--main", join(root, "main.json"), "--base", root, "--head", root, "--repo", "paje"];
    expect(() => main(args)).toThrow("not a dependency_graph/1 graph");
  });

  test.each([
    "ghp_" + "a".repeat(36),
    ["10", "1", "2", "3"].join("."),
    "localhost",
    "db.example" + ".internal",
    "server:8011",
    "/home/someone/x",
    "/etc/passwd",
  ])("rejects a forbidden value (%#)", (value) => {
    expect(forbidden([value]).length).toBeGreaterThan(0);
  });
});

describe("flow selection", () => {
  const graph = () => buildGraph(org(), commits).graph;
  const select = (repo: string, ...paths: string[]) => affected([graph()], [], repo, paths);

  test.each([
    ["builds_on", "quilombo", "scripts/util.ts"],
    ["calls", "chapeleira", "crates/core/src/lib.rs"],
    ["part_of", "escarlate", "apps/a/lib/a.ex"],
  ])("follows %s to the flow and its test", (_kind, repo, path) => {
    expect(select(repo, path)).toEqual({
      run_all: false,
      reasons: [],
      flows: ["flow:gate"],
      tests: ["quilombo:scripts/gate.test.ts"],
      untested_flows: [],
    });
  });

  test.each([
    ["pins", "to-from", true],
    ["reads", "to-from", true],
    ["writes", "to-from", true],
    ["writes", "from-to", true],
    ["provisions", "from-to", true],
    ["provisions", "to-from", false],
    ["pins", "from-to", false],
  ] as const)("%s carries a change %s: %p", (kind, direction, reaches) => {
    const g = graph();
    const x = "component:tempo/x";
    g.nodes.push({ id: x, kind: "component", repo: "tempo", path: "x" });
    const [from, to] = direction === "to-from" ? [G, x] : [x, G];
    g.edges.push({ from, to, kind, source: "extracted", anchor: { repo: "tempo", path: "x", symbol: "x", kind: "module" } });
    expect(affected([g], [], "tempo", ["x"]).run_all).toBe(!reaches);
  });

  test("a new or modified test runs without its flow", () => {
    expect(select("quilombo", "scripts/gate.test.ts").tests).toEqual(["quilombo:scripts/gate.test.ts"]);
    // An undeclared one is not on the graph, so every flow runs with it.
    const added = select("paje", "tests/e2e/new.test.ts");
    expect(added.run_all).toBe(true);
    expect(added.tests).toContain("paje:tests/e2e/new.test.ts");
  });

  test("a test that is also a flow part runs itself and the flow", () => {
    const g = graph();
    const path = "scripts/gate.test.ts";
    g.edges.push({ from: `test:quilombo/${path}`, to: G, kind: "reads", source: "extracted", anchor: { repo: "quilombo", path, symbol: "gate", kind: "test" } });
    g.nodes.push({ id: "component:quilombo/scripts", kind: "component", repo: "quilombo", path: "scripts" });
    g.edges.push({ from: "component:quilombo/scripts", to: "flow:untested", kind: "part_of", source: "declared", anchor: { repo: "quilombo", path, symbol: "gate", kind: "test" } });
    expect(affected([g], [], "quilombo", [path]).flows).toContain("flow:untested");
  });

  test("no text of a changed path reaches the reasons", () => {
    const secret = ["ghp", "a".repeat(36)].join("_");
    for (const path of [`dir/${secret}`, `/x/${secret}`, "safe [REDACTED_PATH]"])
      expect(JSON.stringify(select("paje", path))).not.toContain(path);
  });

  test.each([
    ["quilombo", "../paje/src/x.ts"],
    ["quilombo", "/scripts/gate.ts"],
    ["nowhere", "scripts/gate.ts"],
  ])("a path that is not inside a known repo runs every flow (%s %s)", (repo, path) => {
    expect(select(repo, path)).toMatchObject({ run_all: true, reasons: expect.arrayContaining(["not a repo path: changed path #1"]) });
  });

  test.each([
    ["an unmapped path", "tempo", "src/new.py", "unmapped path: changed path #1"],
    ["a path reaching no flow", "lago", "docs/specs/LAG-S-001.yaml", "no flow is reached from: changed path #1"],
    ["a flow with no test", "paje", "src/x.ts", "flow with no test: flow:untested"],
    ["a path inside a repo node only", "paje", "README.md", "unmapped path: changed path #1"],
  ])("%s runs every flow", (_name, repo, path, reason) => {
    const result = select(repo, path);
    expect(result).toMatchObject({ run_all: true, flows: ["flow:gate", "flow:untested"], untested_flows: ["flow:untested"] });
    expect(result.reasons).toContain(reason);
  });

  test("a missing anchor on the head, or no changed path, runs every flow", () => {
    const head = buildGraph(org({ "paje/src/x.ts": "" }), commits);
    expect(affected([graph(), head.graph], head.missing, "quilombo", ["scripts/util.ts"]).run_all).toBe(true);
    expect(affected([graph()], [], "quilombo", []).run_all).toBe(true);
  });

  test("an edge removed by the head, or only in the base, still selects its flow", () => {
    const without = buildGraph(org({ "quilombo/scripts/gate.ts": "export function gate() {}\n" }), commits).graph;
    const select = (graphs: Graph[]) => affected(graphs, [], "quilombo", ["scripts/util.ts"]);
    expect(select([without]).run_all).toBe(true);
    // main and head without the edge, base with it
    for (const graphs of [[graph(), without], [without, graph(), without]])
      expect(select(graphs)).toMatchObject({ run_all: false, flows: ["flow:gate"] });
  });
});
