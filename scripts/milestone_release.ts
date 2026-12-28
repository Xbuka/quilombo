/**
 * Deterministic milestone release packager and GitHub Release publisher for Boiuna repositories.
 *
 *   bun scripts/milestone_release.ts --repo <path> --milestone <alpha|beta|v0.1|...> [--out-dir <dir>] [--dry-run | --publish]
 *
 * Guarantees:
 *   1. Validates ADLC YAML contracts via quilombo's validateRepos() first (fail-closed).
 *   2. Maps milestone version to canonical SemVer tag.
 *   3. Emits deterministic RELEASE_NOTES.md, <repo>-<tag>-bundle.tar.gz, and SHA256SUMS.
 *   4. Refuses local home paths in generated notes/manifest.
 *   5. With --publish, refuses any branch other than `main` before creating/pushing tag or release.
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { validateRepos } from "./validate_adlc";

export const SEMVER_MAP: Record<string, string> = {
  alpha: "v0.0.1-alpha",
  beta: "v0.0.2-beta",
  "v0.1": "v0.1.0",
  "v0.2": "v0.2.0",
  "v0.3": "v0.3.0",
  "v0.4": "v0.4.0",
  "v1.0": "v1.0.0",
};

interface ExitCriterion {
  id: string;
  statement: string;
  metric: string;
  threshold: string;
  proof: string;
}

interface MilestoneDoc {
  id: string;
  version: string;
  repo: string;
  title: string;
  objective: string;
  in_scope?: string[];
  out_of_scope?: string[];
  exit_criteria?: ExitCriterion[];
  nfr_tradeoffs?: { improves?: string[]; degrades?: string[]; mitigation?: string };
  specs?: string[];
  status?: string;
}

interface SpecDoc {
  id: string;
  milestone: string;
  title: string;
  delivery?: string;
  tasks?: string[];
}

interface TaskDoc {
  id: string;
  spec: string;
  milestone: string;
  title: string;
}

interface RunRecordSummary {
  file: string;
  record_id: string;
  verdict: string;
  counterfactual?: string;
  cache_mode?: string;
  latency_s?: number;
  usd?: number;
}

export interface ReleaseResult {
  repo: string;
  milestone: string;
  tag: string;
  outDir: string;
  notesPath: string;
  bundlePath: string;
  checksumsPath: string;
}

export interface BuildOptions {
  repoPath: string;
  milestone: string;
  outDir?: string;
  schemaDir?: string;
  publish?: boolean;
}

export function mapMilestoneToTag(version: string): string {
  const tag = SEMVER_MAP[version];
  if (!tag) {
    throw new Error(`Unsupported milestone '${version}'. Expected one of: ${Object.keys(SEMVER_MAP).join(", ")}`);
  }
  return tag;
}

function listYaml(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort()
    .map((f) => join(dir, f));
}

function runGit(repoPath: string, args: string[]): { code: number; stdout: string; stderr: string } {
  const proc = Bun.spawnSync(["git", "-C", repoPath, ...args], { stdout: "pipe", stderr: "pipe" });
  return {
    code: proc.exitCode,
    stdout: proc.stdout.toString().trim(),
    stderr: proc.stderr.toString().trim(),
  };
}

function sha256File(filePath: string): string {
  const hash = createHash("sha256");
  hash.update(readFileSync(filePath));
  return hash.digest("hex");
}

function loadEvidence(repoPath: string): { summaries: RunRecordSummary[]; paths: string[] } {
  const evidenceDir = join(repoPath, ".storage", "evidence");
  if (!existsSync(evidenceDir)) return { summaries: [], paths: [] };
  const summaries: RunRecordSummary[] = [];
  const paths: string[] = [];
  for (const name of readdirSync(evidenceDir).filter((f) => f.endsWith(".json")).sort()) {
    const full = join(evidenceDir, name);
    try {
      const parsed = JSON.parse(readFileSync(full, "utf8")) as Record<string, unknown>;
      if (parsed.schema_version === "run_record/1") {
        const cost = (parsed.cost ?? {}) as Record<string, unknown>;
        summaries.push({
          file: name,
          record_id: String(parsed.record_id ?? "unknown"),
          verdict: String(parsed.verdict ?? "unknown"),
          counterfactual: typeof parsed.counterfactual === "string" ? parsed.counterfactual : undefined,
          cache_mode: typeof parsed.cache_mode === "string" ? parsed.cache_mode : undefined,
          latency_s: typeof cost.latency_s === "number" ? cost.latency_s : undefined,
          usd: typeof cost.usd === "number" ? cost.usd : undefined,
        });
        paths.push(full);
      }
    } catch {
      // Ignore unrelated non-run_record JSON files.
    }
  }
  return { summaries, paths };
}

function assertNoHomePath(text: string, label: string): void {
  const match = text.match(/\/(?:Users|home)\/[A-Za-z][\w.-]*/);
  if (match) {
    throw new Error(`Refusing ${label}: contains local home path ${match[0]}`);
  }
}

export function renderReleaseNotes(
  milestone: MilestoneDoc,
  tag: string,
  specs: SpecDoc[],
  tasks: TaskDoc[],
  gitLog: string,
  evidence: RunRecordSummary[],
): string {
  const lines: string[] = [
    `# ${milestone.repo} ${tag} — ${milestone.title}`,
    "",
    `- **Milestone:** \`${milestone.id}\` (\`${milestone.version}\`)`,
    `- **Tag:** \`${tag}\``,
    `- **Status:** \`${milestone.status ?? "active"}\``,
    "",
    "## Objective",
    "",
    milestone.objective,
    "",
    "## Scope",
    "",
    "### In Scope",
    ...(milestone.in_scope ?? []).map((item) => `- ${item}`),
    "",
    "### Out of Scope",
    ...(milestone.out_of_scope ?? []).map((item) => `- ${item}`),
    "",
    "## Exit Criteria",
    "",
    ...(milestone.exit_criteria ?? []).map(
      (ec) => `- **${ec.id}:** ${ec.statement} (\`${ec.metric}\` ${ec.threshold}) — proof: ${ec.proof}`,
    ),
    "",
  ];

  if (milestone.nfr_tradeoffs) {
    lines.push("## NFR Trade-offs", "");
    if ((milestone.nfr_tradeoffs.improves ?? []).length > 0) {
      lines.push("**Improves:**", ...milestone.nfr_tradeoffs.improves!.map((i) => `- ${i}`), "");
    }
    if ((milestone.nfr_tradeoffs.degrades ?? []).length > 0) {
      lines.push("**Degrades:**", ...milestone.nfr_tradeoffs.degrades!.map((d) => `- ${d}`), "");
    }
    if (milestone.nfr_tradeoffs.mitigation) {
      lines.push(`**Mitigation:** ${milestone.nfr_tradeoffs.mitigation}`, "");
    }
  }

  lines.push("## Specs & Tasks", "");
  if (specs.length === 0) {
    lines.push("_No repository-local specs declared for this milestone._", "");
  } else {
    for (const spec of specs) {
      lines.push(`- **${spec.id}** (${spec.delivery ?? "draft"}): ${spec.title}`);
      for (const task of tasks.filter((t) => t.spec === spec.id)) {
        lines.push(`  - **${task.id}:** ${task.title}`);
      }
    }
    lines.push("");
  }

  if (evidence.length > 0) {
    lines.push("## Verified `run_record/1` Evidence", "");
    for (const rec of evidence) {
      const extras = [
        rec.verdict,
        rec.counterfactual ? `counterfactual=${rec.counterfactual}` : null,
        rec.cache_mode ? `cache_mode=${rec.cache_mode}` : null,
        rec.latency_s !== undefined ? `latency_s=${rec.latency_s}` : null,
        rec.usd !== undefined ? `usd=${rec.usd}` : null,
      ].filter(Boolean).join(", ");
      lines.push(`- \`${rec.record_id}\` (\`${rec.file}\`): ${extras}`);
    }
    lines.push("");
  }

  lines.push("## Git Summary", "", "```text", gitLog || "No commits yet (uncommitted working tree).", "```", "");
  return lines.join("\n");
}

export function buildMilestoneRelease(opts: BuildOptions): ReleaseResult {
  const absRepo = resolve(opts.repoPath);
  const repoName = basename(absRepo);
  const tag = mapMilestoneToTag(opts.milestone);
  const schemaDir = opts.schemaDir ?? join(dirname(dirname(import.meta.path)), "schemas");

  const validation = validateRepos([absRepo], schemaDir);
  if (validation.issues.length > 0) {
    const first = validation.issues.slice(0, 5).map((i) => `${i.file} [${i.path}]: ${i.message}`).join("; ");
    throw new Error(`ADLC validation failed (${validation.issues.length} issue(s)): ${first}`);
  }

  const milestoneFile = join(absRepo, "docs", "milestones", `${opts.milestone}.yaml`);
  if (!existsSync(milestoneFile)) {
    throw new Error(`Missing milestone file: ${milestoneFile}`);
  }
  const milestone = Bun.YAML.parse(readFileSync(milestoneFile, "utf8")) as MilestoneDoc;
  const specFiles = listYaml(join(absRepo, "docs", "specs"));
  const taskFiles = listYaml(join(absRepo, "docs", "tasks"));
  const specs = specFiles
    .map((f) => ({ file: f, doc: Bun.YAML.parse(readFileSync(f, "utf8")) as SpecDoc }))
    .filter((s) => s.doc.milestone === milestone.id);
  const tasks = taskFiles
    .map((f) => ({ file: f, doc: Bun.YAML.parse(readFileSync(f, "utf8")) as TaskDoc }))
    .filter((t) => t.doc.milestone === milestone.id);

  if (opts.publish) {
    const branch = runGit(absRepo, ["rev-parse", "--abbrev-ref", "HEAD"]);
    if (branch.code !== 0 || branch.stdout !== "main") {
      throw new Error(`Refusing --publish outside 'main' (current branch: '${branch.stdout || "unknown"}')`);
    }
  }

  const gitLogRes = runGit(absRepo, ["log", "--oneline", "-n", "20"]);
  const gitHeadRes = runGit(absRepo, ["rev-parse", "HEAD"]);
  const gitLog = gitLogRes.code === 0 ? gitLogRes.stdout : "";
  const headSha = gitHeadRes.code === 0 ? gitHeadRes.stdout : "uncommitted";
  const evidence = loadEvidence(absRepo);

  const notes = renderReleaseNotes(
    milestone,
    tag,
    specs.map((s) => s.doc),
    tasks.map((t) => t.doc),
    gitLog,
    evidence.summaries,
  );
  assertNoHomePath(notes, "RELEASE_NOTES.md");

  const outDir = resolve(opts.outDir ?? join(absRepo, ".storage", "releases", tag));
  mkdirSync(outDir, { recursive: true });
  const stageDir = join(outDir, ".stage");
  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(join(stageDir, "docs", "milestones"), { recursive: true });

  const notesPath = join(outDir, "RELEASE_NOTES.md");
  writeFileSync(notesPath, notes, "utf8");
  writeFileSync(join(stageDir, "RELEASE_NOTES.md"), notes, "utf8");
  cpSync(milestoneFile, join(stageDir, "docs", "milestones", basename(milestoneFile)));

  if (specs.length > 0) {
    mkdirSync(join(stageDir, "docs", "specs"), { recursive: true });
    for (const s of specs) cpSync(s.file, join(stageDir, "docs", "specs", basename(s.file)));
  }
  if (tasks.length > 0) {
    mkdirSync(join(stageDir, "docs", "tasks"), { recursive: true });
    for (const t of tasks) cpSync(t.file, join(stageDir, "docs", "tasks", basename(t.file)));
  }
  if (evidence.paths.length > 0) {
    mkdirSync(join(stageDir, "evidence"), { recursive: true });
    for (const p of evidence.paths) cpSync(p, join(stageDir, "evidence", basename(p)));
  }

  const manifest = {
    schema_version: "release_manifest/1",
    repo: repoName,
    milestone_id: milestone.id,
    version: milestone.version,
    tag,
    head_sha: headSha,
    specs: specs.map((s) => s.doc.id),
    tasks: tasks.map((t) => t.doc.id),
    evidence_records: evidence.summaries.map((e) => e.record_id),
  };
  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;
  assertNoHomePath(manifestJson, "manifest.json");
  writeFileSync(join(stageDir, "manifest.json"), manifestJson, "utf8");

  const bundleName = `${repoName}-${tag}-bundle.tar.gz`;
  const bundlePath = join(outDir, bundleName);
  const tarProc = Bun.spawnSync(["tar", "-czf", bundlePath, "-C", stageDir, "."], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  rmSync(stageDir, { recursive: true, force: true });
  if (tarProc.exitCode !== 0) {
    throw new Error(`tar failed: ${tarProc.stderr.toString().trim()}`);
  }

  const checksums = [
    `${sha256File(notesPath)}  RELEASE_NOTES.md`,
    `${sha256File(bundlePath)}  ${bundleName}`,
    "",
  ].join("\n");
  const checksumsPath = join(outDir, "SHA256SUMS");
  writeFileSync(checksumsPath, checksums, "utf8");

  if (opts.publish) {
    const existingTag = runGit(absRepo, ["rev-parse", "-q", "--verify", `refs/tags/${tag}`]);
    if (existingTag.code !== 0) {
      const hasName = runGit(absRepo, ["config", "user.name"]).stdout;
      const tagArgs = hasName
        ? ["tag", "-a", tag, "-m", `${repoName} ${tag}: ${milestone.title}`]
        : [
            "-c",
            "user.name=github-actions[bot]",
            "-c",
            "user.email=41898282+github-actions[bot]@users.noreply.github.com",
            "tag",
            "-a",
            tag,
            "-m",
            `${repoName} ${tag}: ${milestone.title}`,
          ];
      const tagRes = runGit(absRepo, tagArgs);
      if (tagRes.code !== 0) throw new Error(`git tag failed: ${tagRes.stderr}`);
      const pushRes = runGit(absRepo, ["push", "origin", tag]);
      if (pushRes.code !== 0) throw new Error(`git push tag failed: ${pushRes.stderr}`);
    }
    const existingRelease = Bun.spawnSync(["gh", "release", "view", tag], {
      cwd: absRepo,
      stdout: "pipe",
      stderr: "pipe",
    });
    if (existingRelease.exitCode !== 0) {
      // Create as draft first so assets can be uploaded before immutable release locking.
      const draftRes = Bun.spawnSync(
        ["gh", "release", "create", tag, "--draft", "--title", `${repoName} ${tag}`, "--notes-file", notesPath],
        { cwd: absRepo, stdout: "pipe", stderr: "pipe" },
      );
      if (draftRes.exitCode !== 0) throw new Error(`gh release create --draft failed: ${draftRes.stderr.toString().trim()}`);
      const uploadRes = Bun.spawnSync(
        ["gh", "release", "upload", tag, bundlePath, checksumsPath, "--clobber"],
        { cwd: absRepo, stdout: "pipe", stderr: "pipe" },
      );
      if (uploadRes.exitCode !== 0) throw new Error(`gh release upload failed: ${uploadRes.stderr.toString().trim()}`);
      const pubRes = Bun.spawnSync(["gh", "release", "edit", tag, "--draft=false"], {
        cwd: absRepo,
        stdout: "pipe",
        stderr: "pipe",
      });
      if (pubRes.exitCode !== 0) throw new Error(`gh release publish failed: ${pubRes.stderr.toString().trim()}`);
    }
  }

  return { repo: repoName, milestone: milestone.version, tag, outDir, notesPath, bundlePath, checksumsPath };
}

function flag(argv: string[], name: string): string | undefined {
  const idx = argv.indexOf(name);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const repoPath = flag(argv, "--repo") ?? ".";
  const milestone = flag(argv, "--milestone");
  const outDir = flag(argv, "--out-dir");
  const publish = argv.includes("--publish");
  const dryRun = argv.includes("--dry-run");
  if (!milestone || (publish && dryRun)) {
    console.error("usage: milestone_release.ts --repo <path> --milestone <alpha|beta|v0.1|...> [--out-dir <dir>] [--dry-run | --publish]");
    process.exit(2);
  }
  try {
    const res = buildMilestoneRelease({ repoPath, milestone, outDir, publish });
    console.log(`BOIUNA_RELEASE ${JSON.stringify({ mode: publish ? "publish" : "dry-run", ...res })}`);
  } catch (err) {
    console.error(`milestone_release: ${(err as Error).message}`);
    process.exit(1);
  }
}
