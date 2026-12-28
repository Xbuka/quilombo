/**
 * Post-merge automatic milestone release detector and publisher for Boiuna repositories.
 *
 *   bun scripts/auto_release.ts --repo <path> [--dry-run | --publish]
 *
 * Scans `docs/milestones/*.yaml`, selects milestones with `status: done` whose mapped
 * SemVer tag does not yet exist in `git tag -l`, and delegates each one to `buildMilestoneRelease`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type ReleaseResult, buildMilestoneRelease, mapMilestoneToTag } from "./milestone_release";

export interface PendingRelease {
  milestone: string;
  id: string;
  tag: string;
  file: string;
}

interface MilestoneHeader {
  id?: string;
  version?: string;
  status?: string;
}

export function listExistingTags(repoPath: string): Set<string> {
  const proc = Bun.spawnSync(["git", "-C", repoPath, "tag", "-l"], { stdout: "pipe", stderr: "pipe" });
  if (proc.exitCode !== 0) return new Set();
  const lines = proc.stdout.toString().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return new Set(lines);
}

/** Return done milestones whose canonical SemVer tag has not been created yet. */
export function findPendingReleases(repoPath: string, existingTags: Set<string> = listExistingTags(repoPath)): PendingRelease[] {
  const absRepo = resolve(repoPath);
  const dir = join(absRepo, "docs", "milestones");
  if (!existsSync(dir)) return [];
  const pending: PendingRelease[] = [];

  for (const name of readdirSync(dir).filter((f) => f.endsWith(".yaml") || f.endsWith(".yml")).sort()) {
    const file = join(dir, name);
    const parsed = Bun.YAML.parse(readFileSync(file, "utf8")) as MilestoneHeader | null;
    if (!parsed || parsed.status !== "done" || typeof parsed.version !== "string") continue;
    const tag = mapMilestoneToTag(parsed.version);
    if (existingTags.has(tag)) continue;
    pending.push({
      milestone: parsed.version,
      id: typeof parsed.id === "string" ? parsed.id : parsed.version,
      tag,
      file,
    });
  }
  return pending;
}

export function runAutoRelease(repoPath: string, publish: boolean): ReleaseResult[] {
  const absRepo = resolve(repoPath);
  const pending = findPendingReleases(absRepo);
  return pending.map((item) => buildMilestoneRelease({ repoPath: absRepo, milestone: item.milestone, publish }));
}

function flag(argv: string[], name: string): string | undefined {
  const idx = argv.indexOf(name);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const repoPath = flag(argv, "--repo") ?? ".";
  const publish = argv.includes("--publish");
  const dryRun = argv.includes("--dry-run");
  if (publish && dryRun) {
    console.error("usage: auto_release.ts --repo <path> [--dry-run | --publish]");
    process.exit(2);
  }
  try {
    const results = runAutoRelease(repoPath, publish);
    console.log(`BOIUNA_AUTO_RELEASE ${JSON.stringify({ mode: publish ? "publish" : "dry-run", count: results.length, releases: results.map((r) => r.tag) })}`);
  } catch (err) {
    console.error(`auto_release: ${(err as Error).message}`);
    process.exit(1);
  }
}
