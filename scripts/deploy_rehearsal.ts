/**
 * Bootstraps a sample service, builds two images and rehearses deploy, rollback and adapter swap (22a).
 * No cloud account. Writes a `partial` deploy_smoke_receipt/1; only a live deploy can be `ec2_pass`.
 *
 *   bun scripts/deploy_rehearsal.ts --out <receipt.json>
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { bootstrap } from "./bootstrap";
import { composeAdapter } from "./deploy/adapters/compose";
import { dockerAdapter } from "./deploy/adapters/docker";
import { run } from "./deploy/port";
import { rehearse, startCollector, type Rehearsal, type Release } from "./deploy/rehearse";
import { loadSchemaRegistry, validateDocument } from "./validate_adlc";

const ROOT = dirname(import.meta.dir);
const SERVICE = "ec2-sample";

/** A live deploy on a provider adapter: the only case that can be `ec2_pass`. */
export interface Live {
  adapter: string;
  artifacts: string[];
}

export function buildReceipt(input: { result: Rehearsal; current: Release; previous: Release; sha: string; deployedAt: string; live?: Live }) {
  const { result, current, previous, sha, deployedAt, live } = input;
  const passed = result.smoke.passed && result.rollbackRehearsed && result.swapTestPassed;
  const receipt = {
    schema_version: "deploy_smoke_receipt/1",
    receipt_id: `${live ? "live" : "swap"}-${sha.slice(0, 8)}-${current.digest.slice(7, 19)}`,
    service_name: SERVICE,
    stack: "bun",
    deploy_adapter: live?.adapter ?? "compose",
    environment: live ? "live" : "local_swap_test",
    image_digest: current.digest,
    rollback_image_digest: previous.digest,
    receipt_status: passed ? (live ? "ec2_pass" : "partial") : "fail",
    swap_test_passed: result.swapTestPassed,
    onboarding_minutes: result.onboardingMinutes,
    smoke_http_status: result.smoke.status,
    smoke_passed: result.smoke.passed,
    otel_trace_id: result.smoke.traceId,
    rollback_rehearsed: result.rollbackRehearsed,
    deployed_at: deployedAt,
    sha,
    artifacts: (live?.artifacts ?? ["deploy/compose.yaml", "deploy/adapters/compose.ts", "deploy/adapters/docker.ts"]).map((path) => ({
      path: `scripts/${path}`,
      sha256: createHash("sha256").update(readFileSync(join(ROOT, "scripts", path))).digest("hex"),
    })),
  };
  const issues = validateDocument(receipt, "deploy_smoke_receipt.schema.json", loadSchemaRegistry(join(ROOT, "schemas")));
  if (issues.length > 0) {
    throw new Error(`invalid receipt: ${issues.map((i) => `${i.path} ${i.message}`).join("; ")}`);
  }
  return receipt;
}

async function main(out: string): Promise<number> {
  const startedAt = Date.now();
  const work = mkdtempSync(join(tmpdir(), "ec2-sample-"));
  const sha = run(["git", "-C", ROOT, "rev-parse", "HEAD"]);
  const collector = startCollector();
  try {
    bootstrap(
      {
        name: SERVICE, prefix: "SMP", mode: "greenfield", quilomboRef: sha, date: new Date().toISOString().slice(0, 10),
        improves: "Deploy rehearsal without a cloud account", degrades: "Local Docker required", mitigation: "Runs in CI",
      },
      work,
      startedAt,
    );
    const build = (version: string): Release => {
      const tag = `deploy-${SERVICE}:${version}`;
      run(["docker", "build", "--quiet", "--build-arg", `APP_VERSION=${version}`, "--build-arg", `APP_REVISION=${sha}`, "--tag", tag, work]);
      const digest = run(["docker", "image", "inspect", "--format", "{{.Id}}", tag]);
      return { image: tag, digest, version };
    };
    const previous = build("1.0.0");
    const current = build("1.0.1");
    const result = await rehearse({
      service: SERVICE, primary: composeAdapter(), swap: dockerAdapter(), previous, current, collector, startedAt,
    });
    const receipt = buildReceipt({ result, current, previous, sha, deployedAt: new Date().toISOString() });
    mkdirSync(dirname(resolve(out)), { recursive: true });
    writeFileSync(out, `${JSON.stringify(receipt, null, 2)}\n`);
    console.log(JSON.stringify(receipt, null, 2));
    return receipt.receipt_status === "partial" ? 0 : 1;
  } finally {
    collector.stop();
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { out: { type: "string" } } });
  process.exit(await main(values.out ?? ".storage/deploy_smoke_receipt.json"));
}
