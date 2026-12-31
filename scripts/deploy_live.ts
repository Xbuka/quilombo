/**
 * The live EC-2 test on Cloud Run (QUI-S-024): bootstraps the sample service, publishes two images, then
 * deploys, rolls back and redeploys on Cloud Run and runs the same image on the plain OCI adapter.
 * The service is deleted at the end. Run by `.github/workflows/deploy-live.yml`, never by hand.
 *
 *   bun scripts/deploy_live.ts --out <receipt.json>
 *
 * Environment: GCP_PROJECT_ID, GCP_PROJECT_NUMBER, ID_TOKEN (audience: the service URL), and a `gcloud`
 * and `docker` already signed in. The receipt carries no project, URL or token.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { bootstrap } from "./bootstrap";
import { cloudRunAdapter } from "./deploy/adapters/cloudrun";
import { dockerAdapter } from "./deploy/adapters/docker";
import { run, type DeployAdapter } from "./deploy/port";
import { rehearse, selfCollector, type Rehearsal, type Release } from "./deploy/rehearse";
import { buildReceipt } from "./deploy_rehearsal";

const ROOT = dirname(import.meta.dir);
const SERVICE = "ec2-sample";
const REGION = "us-central1";
const IMAGE = "ghcr.io/xbuka/ec2-sample";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`deploy_live: ${name} is not set`);
  return value;
}

/** Cloud Run pulls without credentials, so read the manifest anonymously first and say what to change. */
async function assertPublic(digest: string): Promise<void> {
  const repository = IMAGE.slice("ghcr.io/".length);
  const granted = await fetch(`https://ghcr.io/token?scope=repository:${repository}:pull`);
  const { token } = granted.ok ? ((await granted.json()) as { token?: string }) : { token: undefined };
  const manifest = await fetch(`https://ghcr.io/v2/${repository}/manifests/${digest}`, {
    method: "HEAD",
    headers: {
      authorization: `Bearer ${token ?? ""}`,
      accept: "application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.index.v1+json",
    },
  });
  if (!manifest.ok) throw new Error(`deploy_live: the package ${IMAGE} is not public; change its visibility and run again`);
}

async function main(out: string): Promise<number> {
  const startedAt = Date.now();
  const project = required("GCP_PROJECT_ID");
  const idToken = required("ID_TOKEN");
  required("GCP_PROJECT_NUMBER");
  const sha = run(["git", "-C", ROOT, "rev-parse", "HEAD"]);
  const work = mkdtempSync(join(tmpdir(), "ec2-sample-"));
  try {
    bootstrap(
      {
        name: SERVICE, prefix: "SMP", mode: "greenfield", quilomboRef: sha, date: new Date().toISOString().slice(0, 10),
        improves: "A live deploy behind the port", degrades: "A cloud account is needed", mitigation: "Runs in CI from main",
      },
      work,
      startedAt,
    );
    const publish = (version: string): Release => {
      const tag = `${IMAGE}:live-${sha}-${version}`;
      run(["docker", "build", "--quiet", "--provenance=false", "--build-arg", `APP_VERSION=${version}`, "--build-arg", `APP_REVISION=${sha}`,
        "--label", "org.opencontainers.image.source=https://github.com/Xbuka/quilombo", "--tag", tag, work]);
      run(["docker", "push", "--quiet", tag]);
      const image = run(["docker", "image", "inspect", "--format", "{{index .RepoDigests 0}}", tag]);
      return { image, digest: image.slice(image.indexOf("@") + 1), version };
    };
    const cloudRun = cloudRunAdapter({
      project,
      region: REGION,
      runtimeServiceAccount: `ec2-test-run@${project}.iam.gserviceaccount.com`,
    });
    // Call the URL the identity token was minted for, which may differ from the one gcloud prints.
    const url = `https://${SERVICE}-${required("GCP_PROJECT_NUMBER")}.${REGION}.run.app`;
    const primary: DeployAdapter = {
      ...cloudRun,
      async deploy(request) {
        await cloudRun.deploy(request);
        return { url, headers: { authorization: `Bearer ${idToken}` } };
      },
    };
    let previous: Release;
    let current: Release;
    let result: Rehearsal;
    // Delete the service however this ends, including a failure before rehearse() starts its own cleanup.
    try {
      previous = publish("1.0.0");
      current = publish("1.0.1");
      await assertPublic(current.digest);
      result = await rehearse({
        service: SERVICE, primary, swap: dockerAdapter(), previous, current, collector: selfCollector(), startedAt,
      });
    } finally {
      await primary.down(SERVICE);
    }
    if (!result.smoke.traceId) throw new Error("deploy_live: the service never answered the smoke test; see the lines above");
    const receipt = buildReceipt({
      result, current, previous, sha, deployedAt: new Date().toISOString(),
      live: { adapter: primary.name, artifacts: ["deploy_live.ts", "deploy/adapters/cloudrun.ts", "deploy/adapters/docker.ts"] },
    });
    mkdirSync(dirname(resolve(out)), { recursive: true });
    writeFileSync(out, `${JSON.stringify(receipt, null, 2)}\n`);
    console.log(JSON.stringify(receipt, null, 2));
    return receipt.receipt_status === "ec2_pass" ? 0 : 1;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { out: { type: "string" } } });
  process.exit(await main(values.out ?? ".storage/deploy_smoke_receipt.json"));
}
