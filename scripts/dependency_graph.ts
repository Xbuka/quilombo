/**
 * Platform dependency graph (LAG-ADR-020, LAG-S-017). Reads checkouts of the seven repos as data:
 * nothing inside them is imported or run.
 *
 *   bun scripts/dependency_graph.ts generate --root <dir with the 7 repos> --out <dir>
 *   bun scripts/dependency_graph.ts affected --main <platform.json> --base <root> --head <root> \
 *        --repo <name> [--changed <path>]...
 */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve, sep } from "node:path";

export const REPOS = ["lago", "quilombo", "chapeleira", "escarlate", "tempo", "capoeira", "paje"];
const FLOWS_FILE = "docs/graph/flows.yaml";
const SKIP = new Set([".git", "node_modules", "target", "_build", "deps", ".venv", ".storage", "fixtures"]);

export type NodeKind = "repo" | "component" | "contract" | "infrastructure" | "pipeline" | "flow" | "test";
export type EdgeKind = "builds_on" | "calls" | "reads" | "writes" | "pins" | "provisions" | "part_of" | "verified_by";
export interface Anchor { repo: string; path: string; symbol: string; kind: string }
export interface Node { id: string; kind: NodeKind; repo?: string; path?: string; title?: string }
export interface Edge { from: string; to: string; kind: EdgeKind; source: "extracted" | "declared"; anchor: Anchor }
export interface Graph { schema_version: "dependency_graph/1"; commits: Record<string, string>; nodes: Node[]; edges: Edge[] }
export interface Built { graph: Graph; missing: string[] }

/** Which way a change travels along each edge kind (ADR-020 §1). */
export const IMPACT: Record<EdgeKind, "to-from" | "from-to" | "both"> = {
  builds_on: "to-from",
  calls: "to-from",
  pins: "to-from",
  reads: "to-from",
  writes: "both",
  provisions: "from-to",
  part_of: "from-to",
  verified_by: "from-to",
};

interface Endpoint { node?: string; anchor: Anchor }
interface Flows {
  calls: Array<{ kind: "calls" | "reads" | "writes"; from: Endpoint; to: Endpoint }>;
  flows: Array<{ id: string; title: string; parts: Endpoint[]; tests: Endpoint[] }>;
}

function walk(dir: string, rel = ""): string[] {
  return readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    const path = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) return SKIP.has(e.name) ? [] : walk(dir, path);
    return e.isFile() ? [path] : []; // symlinks are neither, so they are never followed
  });
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The anchored file exists inside the repo and still names the symbol. */
function anchorHolds(repoDir: string, anchor: Anchor): boolean {
  const file = join(repoDir, anchor.path);
  if (!existsSync(file) || !lstatSync(file).isFile()) return false;
  if (!realpathSync(file).startsWith(realpathSync(repoDir) + sep)) return false;
  return new RegExp(`(?<![\\w])${escape(anchor.symbol)}(?![\\w])`).test(readFileSync(file, "utf8"));
}

function kindOf(path: string): NodeKind {
  if (/^\.github\/workflows\/|(^|\/)lefthook\.yml$/.test(path)) return "pipeline";
  if (/^(schemas|docs)\//.test(path)) return "contract";
  return path.endsWith(".tf") ? "infrastructure" : "component";
}

export function buildGraph(root: string, commits: Record<string, string>): Built {
  const nodes = new Map<string, Node>();
  const edges = new Map<string, Edge>();
  const missing: string[] = [];
  const files = new Map<string, Set<string>>();
  for (const repo of REPOS) {
    if (!lstatSync(join(root, repo), { throwIfNoEntry: false })?.isDirectory()) throw new Error(`missing checkout: ${repo}`);
    files.set(repo, new Set(walk(join(root, repo))));
  }
  const read = (repo: string, path: string) => readFileSync(join(root, repo, path), "utf8");
  const yaml = (repo: string, path: string) => (Bun.YAML.parse(read(repo, path)) ?? {}) as Record<string, any>;

  const node = (repo: string, path: string, kind: NodeKind = kindOf(path)): string => {
    const id = `${kind}:${repo}/${path}`;
    nodes.set(id, { id, kind, repo, path });
    return id;
  };
  const repoNode = (repo: string): string => {
    const id = `repo:${repo}`;
    nodes.set(id, { id, kind: "repo", repo });
    return id;
  };
  const edge = (from: string, to: string, kind: EdgeKind, anchor: Anchor, source: Edge["source"] = "extracted") => {
    if (from !== to) edges.set(`${from} ${kind} ${to}`, { from, to, kind, source, anchor });
  };

  const manifests = /(^|\/)(Cargo\.toml|mix\.exs|pyproject\.toml|package\.json)$/;
  const hasManifest = (repo: string, dir: string) =>
    [...files.get(repo)!].some((f) => manifests.test(f) && posix.dirname(f) === dir);

  for (const repo of REPOS) {
    for (const path of [...files.get(repo)!].sort()) {
      const anchor = (symbol: string, kind: string): Anchor => ({ repo, path, symbol, kind });

      // Path dependencies. A repo root is never a component: it would match every path.
      if (manifests.test(path) && path.includes("/")) {
        const dir = posix.dirname(path);
        for (const [, dep] of read(repo, path).matchAll(/(?:\bpath\s*[:=]\s*|"file:)"?((?:\.\.?\/)[^"\n]+)"/g)) {
          const [target, ...rest] = posix.normalize(`${repo}/${dir}/${dep}`).split("/");
          const to = rest.join("/");
          if (REPOS.includes(target) && to && hasManifest(target, to))
            edge(node(repo, dir, "component"), node(target, to, "component"), "builds_on", anchor("path", "config_key"));
        }
      }

      // Workflow pins, checkout refs and the scripts each job runs.
      if (/^\.github\/(workflows\/[^/]+|actions\/[^/]+\/action)\.ya?ml$/.test(path)) {
        const doc = yaml(repo, path);
        const from = node(repo, path, "pipeline");
        const jobs: any[] = Object.values(doc.jobs ?? (doc.runs ? { action: doc.runs } : {}));
        for (const job of jobs) {
          const checkouts: Array<[string, string]> = [];
          for (const step of [job, ...(job.steps ?? [])]) {
            const uses = String(step.uses ?? "");
            const remote = /^Xbuka\/([\w-]+)\/(\.github\/[^@]+)@/.exec(uses);
            const local = /^\.\/(\.github\/.+)$/.exec(uses);
            for (const [target, ref] of [[remote?.[1], remote?.[2]], [repo, local?.[1]]]) {
              if (!target || !ref || !REPOS.includes(target)) continue;
              const file = [ref, `${ref}/action.yml`].find((f) => files.get(target)!.has(f));
              const to = file ? node(target, file, "pipeline") : repoNode(target);
              edge(from, to, target === repo && local ? "builds_on" : "pins", anchor("uses", "config_key"));
            }
            const other = /^Xbuka\/([\w-]+)$/.exec(String(step.with?.repository ?? ""))?.[1];
            if (other && REPOS.includes(other)) {
              checkouts.push([String(step.with.path ?? ""), other]);
              if (other !== repo) edge(from, repoNode(other), "pins", anchor("repository", "config_key"));
            }
            for (const [ref] of String(step.run ?? "").matchAll(/(?:[\w.-]+\/)*scripts\/[\w./-]+\.(?:ts|js|mjs|sh|py|rs|exs)\b/g)) {
              const candidates = [...checkouts].reverse().concat([["", repo]]);
              for (const [dir, target] of candidates) {
                const rel = dir ? (ref.startsWith(`${dir}/`) ? ref.slice(dir.length + 1) : null) : ref;
                if (rel && files.get(target)!.has(rel)) {
                  edge(from, node(target, rel), "builds_on", anchor("run", "config_key"));
                  break;
                }
              }
            }
          }
        }
      }

      // TypeScript scripts that import each other.
      if (/^scripts\/.+\.ts$/.test(path) && !path.endsWith(".test.ts")) {
        for (const [, spec] of read(repo, path).matchAll(/from\s+"(\.\.?\/[^"]+)"/g)) {
          const to = `${posix.join(posix.dirname(path), spec)}.ts`;
          if (files.get(repo)!.has(to)) edge(node(repo, path), node(repo, to), "builds_on", anchor("import", "module"));
        }
      }

      // Shared git hooks pulled by lefthook.
      if (path === "lefthook.yml") {
        for (const remote of yaml(repo, path).remotes ?? []) {
          const other = /github\.com\/Xbuka\/([\w-]+)/.exec(String(remote.git_url))?.[1];
          if (other && REPOS.includes(other))
            edge(node(repo, path), node(other, "hooks"), "pins", anchor("remotes", "config_key"));
        }
      }

      // OpenTofu: the repos a stack manages and the local modules it uses.
      if (path.endsWith(".tf")) {
        const stack = node(repo, posix.dirname(path), "infrastructure");
        const text = read(repo, path);
        for (const [, source] of text.matchAll(/\bsource\s*=\s*"(\.\.?\/[^"]+)"/g))
          edge(stack, node(repo, posix.join(posix.dirname(path), source), "infrastructure"), "builds_on", anchor("source", "config_key"));
        const block = /^variable\s+"repos"\s*\{[\s\S]*?^\}/m.exec(text)?.[0];
        for (const [, name] of (block ?? "").matchAll(/^\s{4}"?([\w.-]+)"?\s*=\s*\{/gm))
          if (REPOS.includes(name)) edge(stack, repoNode(name), "provisions", anchor("repos", "config_key"));
      }
    }
  }

  // Shared schema copies: lago holds the canonical one. Without it, a change in any copy counts.
  const schemas = new Map<string, string[]>();
  for (const repo of REPOS)
    for (const f of files.get(repo)!)
      if (/^schemas\/[^/]+\.json$/.test(f)) schemas.set(f, [...(schemas.get(f) ?? []), repo]);
  for (const [path, [hub, ...copies]] of schemas) {
    for (const copy of copies) {
      const anchor = (repo: string): Anchor => ({ repo, path, symbol: posix.basename(path, ".json"), kind: "schema" });
      edge(node(copy, path), node(hub, path), "builds_on", anchor(copy));
      if (hub !== "lago") edge(node(hub, path), node(copy, path), "builds_on", anchor(hub));
    }
  }

  // Contracts: milestones, specs and tasks point at each other by id.
  const contracts: Array<{ repo: string; path: string; doc: Record<string, any> }> = [];
  for (const repo of REPOS)
    for (const path of files.get(repo)!)
      if (/^docs\/(milestones|specs|tasks)\/[^/]+\.ya?ml$/.test(path)) contracts.push({ repo, path, doc: yaml(repo, path) });
  const byId = new Map(contracts.map((c) => [String(c.doc.id), c]));
  for (const { repo, path, doc } of contracts) {
    const refs = [...(doc.depends_on ?? []), ...(doc.specs ?? []), ...(doc.spec ? [doc.spec] : [])];
    for (const ref of refs.map(String)) {
      const to = byId.get(ref);
      if (to) edge(node(repo, path), node(to.repo, to.path), "builds_on", { repo, path, symbol: ref, kind: "section" });
    }
  }

  if (files.get("lago")!.has(FLOWS_FILE)) {
    const declared = yaml("lago", FLOWS_FILE) as unknown as Flows & { schema_version: string };
    if (declared.schema_version !== "graph_flows/1") throw new Error(`${FLOWS_FILE}: not graph_flows/1`);
    const end = (e: Endpoint, kind?: NodeKind): string => {
      const { repo, path } = e.anchor;
      if (!REPOS.includes(repo) || !existsSync(join(root, repo))) throw new Error(`${FLOWS_FILE}: unknown repo ${repo}`);
      if (!anchorHolds(join(root, repo), e.anchor)) missing.push(`${repo}/${path} ${e.anchor.symbol}`);
      const at = e.node ?? path;
      return node(repo, at, kind ?? kindOf(at));
    };
    for (const call of declared.calls) edge(end(call.from), end(call.to), call.kind, call.from.anchor, "declared");
    for (const flow of declared.flows) {
      const id = `flow:${flow.id}`;
      nodes.set(id, { id, kind: "flow", title: flow.title });
      for (const part of flow.parts) edge(end(part), id, "part_of", part.anchor, "declared");
      for (const t of flow.tests) edge(id, end(t, "test"), "verified_by", t.anchor, "declared");
    }
  }

  const sorted = <T>(map: Map<string, T>) => [...map.keys()].sort().map((k) => map.get(k)!);
  const graph: Graph = {
    schema_version: "dependency_graph/1",
    commits: Object.fromEntries(REPOS.map((r) => [r, commits[r]])),
    nodes: sorted(nodes),
    edges: sorted(edges),
  };
  return { graph, missing: [...new Set(missing)].sort() };
}

const FORBIDDEN: Array<[string, RegExp]> = [
  ["secret", /gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9_-]{20,}|-----BEGIN [A-Z ]*KEY/],
  ["IP address", /\b(\d{1,3}\.){3}\d{1,3}\b|\b([0-9a-f]{1,4}:){4,}[0-9a-f]{1,4}\b|::1\b/i],
  ["host", /localhost|:\/\/|\b[a-z0-9-]+\.(com|io|net|org|dev|cloud|local|internal|lan)(?![\w.-])/i],
  ["port", /[\w.-]+:\d{2,5}\b/],
  ["absolute path", /(^|[\s"'=(:])(~\/|\/(?=[\w.])|[A-Za-z]:\\)|\/(home|Users)\//],
];

/** Every forbidden value found in the given strings, named by kind and never echoed. */
export function forbidden(strings: string[]): string[] {
  return FORBIDDEN.filter(([, re]) => strings.some((s) => re.test(s))).map(([name]) => name);
}

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  return value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
}

/** Mermaid view: repos and flows only, since the whole graph is too large to draw. */
export function renderMermaid(graph: Graph): string {
  const repoOf = new Map(graph.nodes.map((n) => [n.id, n.repo]));
  const links = new Map<string, number>();
  for (const e of graph.edges) {
    const [a, b] = [repoOf.get(e.from), repoOf.get(e.to)];
    if (a && b && a !== b) links.set(`${a} -->|${e.kind}| ${b}`, (links.get(`${a} -->|${e.kind}| ${b}`) ?? 0) + 1);
  }
  const flows = graph.nodes.filter((n) => n.kind === "flow").map((n) => {
    const list = (es: Edge[], end: "from" | "to") => es.map((e) => `\`${e[end].replace(/^[a-z]+:/, "")}\``).join(", ") || "none";
    const parts = graph.edges.filter((e) => e.kind === "part_of" && e.to === n.id);
    const tests = graph.edges.filter((e) => e.kind === "verified_by" && e.from === n.id);
    return `### ${n.title}\n\n- Flow: \`${n.id}\`\n- Parts: ${list(parts, "from")}\n- Tests: ${list(tests, "to")}\n`;
  });
  return [
    "# Platform dependency graph",
    "",
    "Generated (`dependency_graph/1`, LAG-ADR-020). Do not edit. Commits read:",
    "",
    ...Object.entries(graph.commits).map(([r, c]) => `- ${r}: \`${c}\``),
    "",
    "## Repos",
    "",
    "```mermaid",
    "flowchart LR",
    ...[...links.keys()].sort().map((l) => `  ${l}`),
    "```",
    "",
    "## Flows",
    "",
    ...flows,
  ].join("\n");
}

export interface Selection { run_all: boolean; reasons: string[]; flows: string[]; tests: string[]; untested_flows: string[] }

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);
const E2E_TEST = /(^|\/)e2e\/(.*\/)?([^/]*[._]test\.[^/]+|test_[^/]+)$/;

/**
 * Flows and tests a change must run, over the union of the lago main graph and the graphs of the
 * pull request base and head. Anything it cannot place runs every flow.
 */
export function affected(graphs: Graph[], headMissing: string[], repo: string, changed: string[]): Selection {
  const nodes = new Map(graphs.flatMap((g) => g.nodes).map((n) => [n.id, n]));
  const next = new Map<string, Set<string>>();
  const link = (a: string, b: string) => next.set(a, (next.get(a) ?? new Set()).add(b));
  const edges = graphs.flatMap((g) => g.edges);
  for (const e of edges) {
    if (IMPACT[e.kind] !== "from-to") link(e.to, e.from);
    if (IMPACT[e.kind] !== "to-from") link(e.from, e.to);
  }
  const testsOf = (flow: string) => edges.filter((e) => e.kind === "verified_by" && e.from === flow).map((e) => e.to);
  const label = (id: string) => id.replace(/^test:([^/]+)\//, "$1:");

  const flows = new Set<string>();
  const tests = new Set<string>();
  const reasons = new Set<string>(headMissing.map((m) => `missing anchor on the pull request head: ${m}`));
  if (changed.length === 0) reasons.add("no changed path was given");

  // Reasons name a changed path by its position in the input, so none of its text reaches a log.
  for (const [i, path] of changed.entries()) {
    const at = `changed path #${i + 1}`;
    // Only a normalized repo-relative path of a known repo can be placed.
    if (!REPOS.includes(repo) || posix.normalize(path) !== path || /^(\/|\.\.(\/|$))/.test(path)) {
      reasons.add(`not a repo path: ${at}`);
      continue;
    }
    const all = [...nodes.values()].filter(
      (n) => n.repo === repo && n.path !== undefined && n.kind !== "repo" && under(path, n.path),
    );
    // A test always runs. A declared one with nothing else to place is done; any other is also placed.
    const declared = all.some((n) => n.kind === "test" && n.path === path);
    const mapped = all.filter((n) => n.kind !== "test");
    if (declared || E2E_TEST.test(path)) tests.add(`test:${repo}/${path}`);
    if (declared && mapped.length === 0) continue;
    const seen = new Set(mapped.map((n) => n.id));
    for (const id of seen) for (const to of next.get(id) ?? []) seen.add(to); // a Set grows while iterated
    const reached = [...seen].filter((id) => id.startsWith("flow:"));
    if (mapped.length === 0) reasons.add(`unmapped path: ${at}`);
    else if (reached.length === 0) reasons.add(`no flow is reached from: ${at}`);
    reached.forEach((f) => flows.add(f));
  }

  const untested = [...flows].filter((f) => testsOf(f).length === 0);
  untested.forEach((f) => reasons.add(`flow with no test: ${f}`));
  const run_all = reasons.size > 0;
  if (run_all) for (const n of nodes.values()) if (n.kind === "flow") flows.add(n.id);
  flows.forEach((f) => testsOf(f).forEach((t) => tests.add(t)));
  return {
    run_all,
    reasons: [...reasons].sort(),
    flows: [...flows].sort(),
    tests: [...tests].map(label).sort(),
    untested_flows: [...flows].filter((f) => testsOf(f).length === 0).sort(),
  };
}

function commitsOf(root: string): Record<string, string> {
  return Object.fromEntries(
    REPOS.map((r) => [r, execFileSync("git", ["-C", join(root, r), "rev-parse", "HEAD"], { encoding: "utf8" }).trim()]),
  );
}

export function main(argv: string[]): number {
  const [command, ...rest] = argv;
  const all = (flag: string) => rest.flatMap((a, i) => (a === flag ? [rest[i + 1]] : []));
  const one = (flag: string) => {
    const value = all(flag)[0];
    if (!value) throw new Error(`missing ${flag}`);
    return value;
  };
  if (command === "generate") {
    const root = resolve(one("--root"));
    const { graph, missing } = buildGraph(root, commitsOf(root));
    const view = renderMermaid(graph);
    const bad = forbidden([...strings(graph), view]);
    for (const m of missing) console.error(`missing anchor: ${forbidden([m]).length ? "(withheld)" : m}`);
    for (const b of bad) console.error(`forbidden value in the output: ${b}`);
    if (missing.length > 0 || bad.length > 0) return 1;
    const out = one("--out");
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "platform.json"), `${JSON.stringify(graph, null, 2)}\n`);
    writeFileSync(join(out, "platform.md"), view);
    console.log(`OK dependency-graph: ${graph.nodes.length} nodes, ${graph.edges.length} edges`);
    return 0;
  }
  if (command === "affected") {
    const [base, head] = [one("--base"), one("--head")].map((d) => buildGraph(resolve(d), commitsOf(resolve(d))));
    const lagoMain = JSON.parse(readFileSync(one("--main"), "utf8")) as Graph;
    if (lagoMain.schema_version !== "dependency_graph/1" || !lagoMain.nodes?.length || !lagoMain.edges?.length)
      throw new Error("--main is not a dependency_graph/1 graph");
    const result = affected([lagoMain, base.graph, head.graph], head.missing, one("--repo"), all("--changed"));
    // A test path comes from the pull request, so it is checked before reaching a log.
    console.log(JSON.stringify(result, (_key, v) => (typeof v === "string" && forbidden([v]).length ? "(withheld)" : v), 2));
    return 0;
  }
  console.error("usage: dependency_graph.ts generate|affected (see the file header)");
  return 2;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
