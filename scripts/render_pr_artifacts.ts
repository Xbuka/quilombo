/**
 * Deterministic renderer for the Option A `Contract` PR Artifact.
 *
 *   bun scripts/render_pr_artifacts.ts --repo <path> --milestone <alpha|beta|v0.1|...> --out <file>
 *
 * Validates ADLC YAML contracts first (fail-closed), reads Intent frontmatter + Milestone +
 * matching Specs (with ACs, verify_layers, and AST anchors) + matching Tasks, rejects local
 * home paths before writing, and emits clean English Markdown with zero line numbers.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { validateRepos } from "./validate_adlc";

interface AstAnchor {
  repo?: string;
  path: string;
  symbol: string;
  kind: string;
  ast_hash?: string;
}

interface GlossaryTerm {
  term: string;
  definition: string;
  owner_repo: string;
  aliases_forbidden?: string[];
  example?: string;
}

interface GlossaryDoc {
  terms?: GlossaryTerm[];
}

interface AcItem {
  id: string;
  layer: string;
  statement: string;
  oracle: string;
  recipe: string;
  threshold: string;
}

interface ExitCriterion {
  id: string;
  statement: string;
  metric: string;
  threshold: string;
  proof: string;
}

interface IntentMeta {
  id?: string;
  title?: string;
  description?: string;
}

interface MilestoneDoc {
  id: string;
  version: string;
  repo: string;
  title: string;
  objective: string;
  status?: string;
  exit_criteria?: ExitCriterion[];
}

interface SpecDoc {
  id: string;
  milestone: string;
  title: string;
  why: string;
  risk_class: string;
  delivery?: string;
  verify_layers: string[];
  anchors: AstAnchor[];
  acs: AcItem[];
  tasks: string[];
}

interface TaskDoc {
  id: string;
  spec: string;
  milestone: string;
  title: string;
  objective: string;
  touch: string[];
  verify_commands: string[];
  done_when: string;
}

function listYaml(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort()
    .map((f) => join(dir, f));
}

function parseIntentFrontmatter(intentPath: string): IntentMeta {
  if (!existsSync(intentPath)) return {};
  const raw = readFileSync(intentPath, "utf8");
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const parsed = Bun.YAML.parse(match[1]) as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== "object") return {};
  return {
    id: typeof parsed.id === "string" ? parsed.id : undefined,
    title: typeof parsed.title === "string" ? parsed.title : undefined,
    description: typeof parsed.description === "string" ? parsed.description : undefined,
  };
}

function assertNoHomePath(text: string): void {
  const match = text.match(/\/(?:Users|home)\/[A-Za-z][\w.-]*/);
  if (match) {
    throw new Error(`Refusing Contract artifact: contains local home path ${match[0]}`);
  }
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchGlossaryTerms(brainPath: string | undefined, content: string): GlossaryTerm[] {
  if (!brainPath) return [];
  const glossaryFile = join(resolve(brainPath), "docs", "glossary.yaml");
  if (!existsSync(glossaryFile)) return [];
  const parsed = Bun.YAML.parse(readFileSync(glossaryFile, "utf8")) as GlossaryDoc | null;
  const terms = Array.isArray(parsed?.terms) ? parsed.terms : [];
  return terms.filter((entry) => {
    if (typeof entry?.term !== "string" || entry.term.trim().length === 0) return false;
    const escaped = escapeRegExp(entry.term.trim());
    return new RegExp(`(^|[^A-Za-z0-9_])${escaped}([^A-Za-z0-9_]|$)`, "i").test(content);
  });
}

export function renderContractMarkdown(opts: {
  repoPath: string;
  milestone: string;
  brainPath?: string;
  schemaDir?: string;
}): string {
  const absRepo = resolve(opts.repoPath);
  const schemaDir = opts.schemaDir ?? join(dirname(dirname(import.meta.path)), "schemas");
  const reposToValidate = Array.from(new Set([absRepo, ...(opts.brainPath ? [resolve(opts.brainPath)] : [])]));
  const validation = validateRepos(reposToValidate, schemaDir);
  if (validation.issues.length > 0) {
    const first = validation.issues.slice(0, 5).map((i) => `${i.file} [${i.path}]: ${i.message}`).join("; ");
    throw new Error(`ADLC validation failed (${validation.issues.length} issue(s)): ${first}`);
  }

  const milestoneFile = join(absRepo, "docs", "milestones", `${opts.milestone}.yaml`);
  if (!existsSync(milestoneFile)) {
    throw new Error(`Missing milestone file: ${milestoneFile}`);
  }
  const milestone = Bun.YAML.parse(readFileSync(milestoneFile, "utf8")) as MilestoneDoc;
  const intent = parseIntentFrontmatter(join(absRepo, "docs", "intent.md"));
  const specs = listYaml(join(absRepo, "docs", "specs"))
    .map((f) => Bun.YAML.parse(readFileSync(f, "utf8")) as SpecDoc)
    .filter((s) => s.milestone === milestone.id);
  const tasks = listYaml(join(absRepo, "docs", "tasks"))
    .map((f) => Bun.YAML.parse(readFileSync(f, "utf8")) as TaskDoc)
    .filter((t) => t.milestone === milestone.id);

  const lines: string[] = [
    `# Contract — \`${milestone.repo}\` \`${milestone.version}\` (\`${milestone.id}\`)`,
    "",
    "_Deterministically rendered from Plane 1 Git contracts (OKF Intent + YAML Milestone/Specs/Tasks). Zero line numbers._",
    "",
    "## Intent",
    "",
    intent.id ? `- **ID:** \`${intent.id}\`` : "- **ID:** _not declared_",
    intent.title ? `- **Title:** ${intent.title}` : "- **Title:** _not declared_",
    intent.description ? `- **Summary:** ${intent.description}` : "- **Summary:** _not declared_",
    "- **Source:** `docs/intent.md`",
    "",
    "## Milestone",
    "",
    `- **ID:** \`${milestone.id}\` (\`${milestone.version}\`, status: \`${milestone.status ?? "active"}\`)`,
    `- **Title:** ${milestone.title}`,
    `- **Objective:** ${milestone.objective}`,
    "",
  ];

  if ((milestone.exit_criteria ?? []).length > 0) {
    lines.push("### Exit Criteria", "");
    for (const ec of milestone.exit_criteria!) {
      lines.push(`- **${ec.id}:** ${ec.statement} (\`${ec.metric}\` ${ec.threshold}) — proof: ${ec.proof}`);
    }
    lines.push("");
  }

  lines.push("## Specs & Acceptance Criteria", "");
  if (specs.length === 0) {
    lines.push(`_No repository-local specs declared yet for \`${milestone.id}\` (skeleton milestone)._`, "");
  } else {
    for (const spec of specs) {
      lines.push(
        `### ${spec.id} — ${spec.title}`,
        "",
        `- **Risk:** \`${spec.risk_class}\` | **Delivery:** \`${spec.delivery ?? "draft"}\` | **Verify layers:** ${spec.verify_layers.map((l) => `\`${l}\``).join(", ")}`,
        `- **Why:** ${spec.why}`,
        "",
        "**AST Anchors:**",
        ...spec.anchors.map(
          (a) =>
            `- \`${a.repo ? `${a.repo}::` : ""}${a.path}\` :: \`${a.symbol}\` (\`${a.kind}\`${a.ast_hash ? `, \`${a.ast_hash}\`` : ""})`,
        ),
        "",
        "**Acceptance Criteria:**",
        "",
        "| ID | Layer | Statement | Threshold | Recipe |",
        "| --- | --- | --- | --- | --- |",
        ...spec.acs.map((ac) => `| \`${ac.id}\` | \`${ac.layer}\` | ${ac.statement} | ${ac.threshold} | \`${ac.recipe}\` |`),
        "",
        "**Tasks:**",
        "",
      );
      for (const task of tasks.filter((t) => t.spec === spec.id)) {
        lines.push(
          `#### ${task.id} — ${task.title}`,
          "",
          `- **Objective:** ${task.objective}`,
          `- **Touch:** ${task.touch.map((p) => `\`${p}\``).join(", ")}`,
          `- **Verify:** ${task.verify_commands.map((c) => `\`${c}\``).join(" · ")}`,
          `- **Done when:** ${task.done_when}`,
          "",
        );
      }
    }
  }

  const matchedTerms = matchGlossaryTerms(opts.brainPath, lines.join("\n"));
  if (matchedTerms.length > 0) {
    lines.push(
      "## Domain Glossary (Matched Terms)",
      "",
      "| Term | Owner | Definition | Forbidden Aliases |",
      "| --- | --- | --- | --- |",
      ...matchedTerms.map(
        (t) =>
          `| \`${t.term}\` | \`${t.owner_repo}\` | ${t.definition} | ${(t.aliases_forbidden ?? []).join(", ") || "—"} |`,
      ),
      "",
    );
  }

  const output = lines.join("\n").trimEnd() + "\n";
  assertNoHomePath(output);
  return output;
}

function flag(argv: string[], name: string): string | undefined {
  const idx = argv.indexOf(name);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const repoPath = flag(argv, "--repo") ?? ".";
  const milestone = flag(argv, "--milestone");
  const brainPath = flag(argv, "--brain");
  const out = flag(argv, "--out");
  if (!milestone || !out) {
    console.error("usage: render_pr_artifacts.ts --repo <path> --milestone <alpha|beta|v0.1|...> [--brain <path>] --out <file>");
    process.exit(2);
  }
  try {
    const markdown = renderContractMarkdown({ repoPath, milestone, brainPath });
    const absOut = resolve(out);
    mkdirSync(dirname(absOut), { recursive: true });
    writeFileSync(absOut, markdown, "utf8");
    console.log(`BOIUNA_CONTRACT_RENDERED ${JSON.stringify({ repo: basename(resolve(repoPath)), milestone, out: absOut, bytes: markdown.length })}`);
  } catch (err) {
    console.error(`render_pr_artifacts: ${(err as Error).message}`);
    process.exit(1);
  }
}
