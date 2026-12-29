import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { renderSkeleton, type BootstrapOptions } from "./bootstrap/templates";
import { validateRepos } from "./validate_adlc";

const SCHEMA_DIR = join(dirname(dirname(import.meta.path)), "schemas");

export function checkOptions(o: BootstrapOptions): void {
  const fail = (message: string): never => {
    throw new Error(`bootstrap: ${message}`);
  };
  if (!/^[a-z][a-z0-9-]{1,38}$/.test(o.name)) fail("--name must be a lowercase slug");
  if (!/^[A-Z]{3}$/.test(o.prefix)) fail("--prefix must be three uppercase letters");
  if (o.mode !== "greenfield" && o.mode !== "legacy") fail("--mode must be greenfield or legacy");
  if (o.mode === "legacy" && !["repo", "external", "linkage"].includes(o.sot ?? "")) {
    fail("legacy mode needs --sot repo|external|linkage");
  }
  if (o.mode === "greenfield" && (o.sot || o.tracker)) fail("--sot and --tracker apply to legacy mode only");
  if (!/^[0-9a-f]{40}$/.test(o.quilomboRef)) fail("--quilombo-ref must be a full commit SHA");
  for (const key of ["improves", "degrades", "mitigation"] as const) {
    if (!o[key]?.trim()) fail(`--${key} is required (NFR trade-off)`);
  }
}

export interface BootstrapResult {
  files: string[];
  onboarding_minutes: number;
}

export function bootstrap(o: BootstrapOptions, outDir: string, startedAt: number = Date.now()): BootstrapResult {
  checkOptions(o);
  const target = resolve(outDir);
  if (existsSync(target) && readdirSync(target).length > 0) throw new Error("bootstrap: --out must be empty");
  const files = renderSkeleton(o);
  for (const [path, content] of Object.entries(files)) {
    const file = join(target, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  const { issues } = validateRepos([target], SCHEMA_DIR);
  if (issues.length > 0) {
    throw new Error(`bootstrap: generated contracts are invalid: ${issues.map((i) => `${i.path} ${i.message}`).join("; ")}`);
  }
  const onboarding_minutes = Number(((Date.now() - startedAt) / 60_000).toFixed(3));
  mkdirSync(join(target, ".storage"), { recursive: true });
  writeFileSync(
    join(target, ".storage", "onboarding.json"),
    `${JSON.stringify({ name: o.name, mode: o.mode, onboarding_minutes })}\n`,
  );
  return { files: Object.keys(files).sort(), onboarding_minutes };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: Object.fromEntries(
      ["name", "prefix", "mode", "sot", "tracker", "improves", "degrades", "mitigation", "out", "quilombo-ref", "started-at"].map(
        (name) => [name, { type: "string" as const }],
      ),
    ),
  });
  const v = values as Record<string, string | undefined>;
  try {
    if (!v.out) throw new Error("bootstrap: --out is required");
    const startedAt = v["started-at"] ? Date.parse(v["started-at"]) : Date.now();
    if (Number.isNaN(startedAt)) throw new Error("bootstrap: --started-at must be ISO 8601");
    const head = Bun.spawnSync(["git", "-C", dirname(import.meta.path), "rev-parse", "origin/main"]);
    const result = bootstrap(
      {
        name: v.name ?? "",
        prefix: v.prefix ?? "",
        mode: v.mode as BootstrapOptions["mode"],
        sot: v.sot as BootstrapOptions["sot"],
        tracker: v.tracker,
        improves: v.improves ?? "",
        degrades: v.degrades ?? "",
        mitigation: v.mitigation ?? "",
        quilomboRef: v["quilombo-ref"] ?? head.stdout.toString().trim(),
        date: new Date().toISOString().slice(0, 10),
      },
      v.out,
      startedAt,
    );
    console.log(`OK bootstrap: ${result.files.length} file(s), onboarding_minutes=${result.onboarding_minutes}`);
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}
