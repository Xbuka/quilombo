/**
 * Deterministic Boiuna status dashboard generator (proto-`indio status`).
 *
 *   bun scripts/status.ts --brain <lago_path> [repo_paths...] [--github] [--project-url <url>] [--out <file>] [--json]
 *
 * Reads Plane 1 ADLC YAML contracts (after fail-closed schema validation) and, with --github,
 * queries live releases, open PRs, and open Plane 2 issues via `gh`. Never writes secrets or local
 * home paths into the rendered output.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { validateRepos } from "./validate_adlc";

interface MilestoneSummary {
  id: string;
  version: string;
  repo: string;
  scope: string;
  title: string;
  status: string;
  specs: string[];
}

interface SpecSummary {
  id: string;
  repo: string;
  milestone: string;
  delivery: string;
}

interface GithubRepoStatus {
  repo: string;
  latestRelease: string;
  openPrs: Array<{ number: number; title: string; url: string }>;
  openIssues: Array<{ number: number; title: string; labels: string[]; url: string }>;
}

export interface StatusSnapshot {
  org: string;
  projectUrl: string | null;
  roadmap: MilestoneSummary[];
  repos: Array<{
    repo: string;
    milestonesDone: number;
    milestonesTotal: number;
    specsVerified: number;
    specsTotal: number;
    latestRelease: string;
    openPrs: number;
    openIssues: number;
  }>;
  glossaryTerms: number;
  openPrs: Array<{ repo: string; number: number; title: string; url: string }>;
  readyIssues: Array<{ repo: string; number: number; title: string; labels: string[]; url: string }>;
}

const VERSION_ORDER = ["alpha", "beta", "v0.1", "v0.2", "v0.3", "v0.4", "v1.0"];

function listYaml(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort()
    .map((f) => join(dir, f));
}

function queryGithub(org: string, repo: string): GithubRepoStatus {
  const slug = `${org}/${repo}`;
  const relProc = Bun.spawnSync(["gh", "release", "list", "-R", slug, "--limit", "1", "--json", "tagName", "--jq", ".[0].tagName // \"none\""], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const latestRelease = relProc.exitCode === 0 ? relProc.stdout.toString().trim() || "none" : "unknown";

  const prProc = Bun.spawnSync(["gh", "pr", "list", "-R", slug, "--state", "open", "--json", "number,title,url"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  let openPrs: Array<{ number: number; title: string; url: string }> = [];
  if (prProc.exitCode === 0) {
    try {
      openPrs = JSON.parse(prProc.stdout.toString()) as Array<{ number: number; title: string; url: string }>;
    } catch {
      openPrs = [];
    }
  }

  const issueProc = Bun.spawnSync(["gh", "issue", "list", "-R", slug, "--state", "open", "--json", "number,title,labels,url"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  let openIssues: Array<{ number: number; title: string; labels: string[]; url: string }> = [];
  if (issueProc.exitCode === 0) {
    try {
      const raw = JSON.parse(issueProc.stdout.toString()) as Array<{
        number: number;
        title: string;
        labels: Array<{ name: string }>;
        url: string;
      }>;
      openIssues = raw.map((i) => ({
        number: i.number,
        title: i.title,
        labels: (i.labels ?? []).map((l) => l.name),
        url: i.url,
      }));
    } catch {
      openIssues = [];
    }
  }

  return { repo, latestRelease, openPrs, openIssues };
}

function assertNoHomePath(text: string): void {
  const match = text.match(/\/(?:Users|home)\/[A-Za-z][\w.-]*/);
  if (match) {
    throw new Error(`Refusing STATUS output: contains local home path ${match[0]}`);
  }
}

export function buildStatusSnapshot(opts: {
  brainPath: string;
  repoPaths: string[];
  schemaDir?: string;
  org?: string;
  projectUrl?: string | null;
  includeGithub?: boolean;
}): StatusSnapshot {
  const org = opts.org ?? "Xbuka";
  const schemaDir = opts.schemaDir ?? join(dirname(dirname(import.meta.path)), "schemas");
  const allPaths = Array.from(new Set([resolve(opts.brainPath), ...opts.repoPaths.map((p) => resolve(p))]));
  const validation = validateRepos(allPaths, schemaDir);
  if (validation.issues.length > 0) {
    const first = validation.issues.slice(0, 5).map((i) => `${i.file} [${i.path}]: ${i.message}`).join("; ");
    throw new Error(`ADLC validation failed (${validation.issues.length} issue(s)): ${first}`);
  }

  const milestones: MilestoneSummary[] = [];
  const specs: SpecSummary[] = [];
  let glossaryTerms = 0;

  for (const repoPath of allPaths) {
    const glossaryFile = join(repoPath, "docs", "glossary.yaml");
    if (existsSync(glossaryFile)) {
      const parsed = Bun.YAML.parse(readFileSync(glossaryFile, "utf8")) as { terms?: unknown[] } | null;
      glossaryTerms += Array.isArray(parsed?.terms) ? parsed.terms.length : 0;
    }
    for (const file of listYaml(join(repoPath, "docs", "milestones"))) {
      const m = Bun.YAML.parse(readFileSync(file, "utf8")) as MilestoneSummary;
      milestones.push({
        id: m.id,
        version: m.version,
        repo: m.repo,
        scope: m.scope,
        title: m.title,
        status: m.status,
        specs: Array.isArray(m.specs) ? m.specs : [],
      });
    }
    for (const file of listYaml(join(repoPath, "docs", "specs"))) {
      const s = Bun.YAML.parse(readFileSync(file, "utf8")) as SpecSummary;
      specs.push({ id: s.id, repo: s.repo, milestone: s.milestone, delivery: s.delivery });
    }
  }

  const roadmap = milestones
    .filter((m) => m.scope === "global" || m.repo === "lago")
    .sort((a, b) => VERSION_ORDER.indexOf(a.version) - VERSION_ORDER.indexOf(b.version));

  const repoNames = Array.from(new Set([...milestones.map((m) => m.repo), ...specs.map((s) => s.repo)])).sort();
  const ghByRepo = new Map<string, GithubRepoStatus>();
  if (opts.includeGithub) {
    for (const name of repoNames) {
      ghByRepo.set(name, queryGithub(org, name));
    }
  }

  const repos = repoNames.map((repo) => {
    const rm = milestones.filter((m) => m.repo === repo);
    const rs = specs.filter((s) => s.repo === repo);
    const gh = ghByRepo.get(repo);
    return {
      repo,
      milestonesDone: rm.filter((m) => m.status === "done").length,
      milestonesTotal: rm.length,
      specsVerified: rs.filter((s) => s.delivery === "verified").length,
      specsTotal: rs.length,
      latestRelease: gh?.latestRelease ?? "offline",
      openPrs: gh?.openPrs.length ?? 0,
      openIssues: gh?.openIssues.length ?? 0,
    };
  });

  const openPrs = Array.from(ghByRepo.values()).flatMap((g) => g.openPrs.map((p) => ({ repo: g.repo, ...p })));
  const readyIssues = Array.from(ghByRepo.values()).flatMap((g) =>
    g.openIssues.map((i) => ({ repo: g.repo, ...i })),
  );

  return {
    org,
    projectUrl: opts.projectUrl ?? null,
    roadmap,
    repos,
    glossaryTerms,
    openPrs,
    readyIssues,
  };
}

export function renderStatusMarkdown(snapshot: StatusSnapshot): string {
  const lines: string[] = [
    "# Boiuna — Live Status & Roadmap",
    "",
    "_Generated deterministically from Plane 1 (`lago` + sibling ADLC contracts) and Plane 2 (GitHub Releases / PRs / Issues). Zero manual drift._",
    "",
    snapshot.projectUrl
      ? `- **GitHub Project Board (Plane 2):** [${snapshot.projectUrl}](${snapshot.projectUrl})`
      : "- **GitHub Project Board (Plane 2):** _not configured_",
    `- **BDD Glossary Terms (\`lago/docs/glossary.yaml\`):** \`${snapshot.glossaryTerms}\``,
    "",
    "## Global Milestone Roadmap (`lago`)",
    "",
    "| Version | ID | Status | Title |",
    "| --- | --- | --- | --- |",
    ...snapshot.roadmap.map((m) => `| \`${m.version}\` | \`${m.id}\` | \`${m.status}\` | ${m.title} |`),
    "",
    "## Repository Health",
    "",
    "| Repo | Milestones (`done/total`) | Specs (`verified/total`) | Latest Release | Open PRs | Open Issues |",
    "| --- | --- | --- | --- | ---: | ---: |",
    ...snapshot.repos.map(
      (r) =>
        `| \`${r.repo}\` | ${r.milestonesDone}/${r.milestonesTotal} | ${r.specsVerified}/${r.specsTotal} | \`${r.latestRelease}\` | ${r.openPrs} | ${r.openIssues} |`,
    ),
    "",
    "## Open Pull Requests",
    "",
  ];

  if (snapshot.openPrs.length === 0) {
    lines.push("_No open Pull Requests._", "");
  } else {
    lines.push("| Repo | PR | Title |", "| --- | --- | --- |");
    for (const p of snapshot.openPrs) {
      lines.push(`| \`${p.repo}\` | [#${p.number}](${p.url}) | ${p.title} |`);
    }
    lines.push("");
  }

  lines.push("## Plane 2 Queue (Open Issues)", "");
  if (snapshot.readyIssues.length === 0) {
    lines.push("_No open issues._", "");
  } else {
    lines.push("| Repo | Issue | Labels | Title |", "| --- | --- | --- | --- |");
    for (const i of snapshot.readyIssues) {
      lines.push(`| \`${i.repo}\` | [#${i.number}](${i.url}) | ${i.labels.map((l) => `\`${l}\``).join(" ")} | ${i.title} |`);
    }
    lines.push("");
  }

  const out = `${lines.join("\n").trimEnd()}\n`;
  assertNoHomePath(out);
  return out;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  let brainPath: string | null = null;
  let projectUrl: string | null = null;
  let outFile: string | null = null;
  let includeGithub = false;
  let jsonOut = false;
  const repoPaths: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--brain" && args[i + 1]) {
      brainPath = args[++i];
    } else if (a === "--project-url" && args[i + 1]) {
      projectUrl = args[++i];
    } else if (a === "--out" && args[i + 1]) {
      outFile = args[++i];
    } else if (a === "--github") {
      includeGithub = true;
    } else if (a === "--json") {
      jsonOut = true;
    } else {
      repoPaths.push(a);
    }
  }

  if (!brainPath) {
    console.error("usage: status.ts --brain <lago_path> [repo_paths...] [--github] [--project-url <url>] [--out <file>] [--json]");
    process.exit(2);
  }

  try {
    const snapshot = buildStatusSnapshot({ brainPath, repoPaths, projectUrl, includeGithub });
    const rendered = jsonOut ? `${JSON.stringify(snapshot, null, 2)}\n` : renderStatusMarkdown(snapshot);
    if (outFile) {
      const absOut = resolve(outFile);
      mkdirSync(dirname(absOut), { recursive: true });
      writeFileSync(absOut, rendered, "utf8");
      console.log(`BOIUNA_STATUS ${JSON.stringify({ out: absOut, repos: snapshot.repos.length, issues: snapshot.readyIssues.length, openPrs: snapshot.openPrs.length })}`);
    } else {
      process.stdout.write(rendered);
    }
  } catch (err) {
    console.error(`status: ${(err as Error).message}`);
    process.exit(1);
  }
}
