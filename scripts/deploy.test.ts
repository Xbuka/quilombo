import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { cloudRunAdapter } from "./deploy/adapters/cloudrun";
import { composeAdapter } from "./deploy/adapters/compose";
import { dockerAdapter } from "./deploy/adapters/docker";
import { loopbackUrl, type DeployAdapter, type Runner } from "./deploy/port";
import { rehearse, selfCollector, smoke, type Collector, type Release } from "./deploy/rehearse";
import { buildReceipt } from "./deploy_rehearsal";
import { loadSchemaRegistry, validateDocument } from "./validate_adlc";

const release = (version: string, hex: string): Release => ({ image: `app:${version}`, digest: `sha256:${hex.repeat(64)}`, version });
const previous = release("1.0.0", "a");
const current = release("1.0.1", "b");

/** In-memory adapter: serves the deployed image's version and reports its span to the collector. */
function fake(broken: string[] = []) {
  const spans = new Set<string>();
  const log: string[] = [];
  let server: ReturnType<typeof Bun.serve> | undefined;
  const collector: Collector = { endpoint: "http://collector", received: (id) => spans.has(id), stop: () => {} };
  const adapter: DeployAdapter = {
    name: "fake",
    async deploy({ image }) {
      server?.stop(true);
      log.push(image);
      const version = image.split(":")[1]!;
      server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch(request) {
          const traceId = crypto.randomUUID().replaceAll("-", "");
          spans.add(traceId);
          const path = new URL(request.url).pathname;
          return Response.json(path === "/version" ? { version } : {}, {
            status: broken.includes(version) ? 500 : 200,
            headers: { "x-trace-id": traceId },
          });
        },
      });
      return { url: `http://127.0.0.1:${server.port}` };
    },
    async down() {
      server?.stop(true);
      server = undefined;
    },
  };
  return { adapter, collector, log };
}

const rehearseFake = async (broken: string[] = []) => {
  const main = fake(broken);
  const swap: DeployAdapter = { ...main.adapter, name: "other" };
  const result = await rehearse({
    service: "sample", primary: main.adapter, swap, previous, current, collector: main.collector, startedAt: Date.now(), attempts: 1,
  });
  return { result, log: main.log };
};

const receiptFor = (result: Awaited<ReturnType<typeof rehearseFake>>["result"]) =>
  buildReceipt({ result, previous, current, sha: "c".repeat(40), deployedAt: "2026-12-29T00:00:00Z" });

describe("deploy port", () => {
  test("rolls back by the previous image and swaps adapters with the same image", async () => {
    const { result, log } = await rehearseFake();
    expect(log).toEqual(["app:1.0.0", "app:1.0.1", "app:1.0.0", "app:1.0.1", "app:1.0.1"]);
    expect(receiptFor(result).receipt_status).toBe("partial");
    expect(result.rollbackRehearsed && result.swapTestPassed).toBe(true);
  });

  test("an unhealthy release yields a fail receipt", async () => {
    const { result } = await rehearseFake(["1.0.1"]);
    const receipt = receiptFor(result);
    expect(receipt.receipt_status).toBe("fail");
    expect(receipt.smoke_passed).toBe(false);
  });

  test("a healthy service whose span never arrives does not pass smoke", async () => {
    const { adapter } = fake();
    const { url } = await adapter.deploy({ service: "sample", image: current.image, env: {} });
    const silent: Collector = { endpoint: "", received: () => false, stop: () => {} };
    expect((await smoke(url, current.version, silent, 1)).passed).toBe(false);
    await adapter.down("sample");
  });

  test("a live result is ec2_pass only when it passed", async () => {
    const { result } = await rehearseFake();
    const receipt = buildReceipt({
      result, previous, current, sha: "c".repeat(40), deployedAt: "2026-12-29T00:00:00Z",
      live: { adapter: "cloudrun", artifacts: ["deploy_live.ts"] },
    });
    expect(receipt.receipt_status).toBe("ec2_pass");
    expect(receipt.environment).toBe("live");
    const { result: broken } = await rehearseFake(["1.0.1"]);
    const failed = buildReceipt({
      result: broken, previous, current, sha: "c".repeat(40), deployedAt: "2026-12-29T00:00:00Z",
      live: { adapter: "cloudrun", artifacts: ["deploy_live.ts"] },
    });
    expect(failed.receipt_status).toBe("fail");
    expect(await selfCollector().received("", "http://127.0.0.1:1", {})).toBe(false);
  });

  test("smoke falls back to /health when the platform answers /healthz", async () => {
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/healthz") return new Response("not found", { status: 404 });
        return Response.json({ version: "1.0.1" }, { headers: { "x-trace-id": "d".repeat(32) } });
      },
    });
    const collector: Collector = { endpoint: "", received: () => true, stop: () => {} };
    expect((await smoke(`http://127.0.0.1:${server.port}`, "1.0.1", collector, 1, 1)).passed).toBe(true);
    server.stop(true);
  });

  test("identical images cannot prove a rollback", async () => {
    const main = fake();
    await expect(
      rehearse({ service: "s", primary: main.adapter, swap: main.adapter, previous, current: previous, collector: main.collector, startedAt: 0 }),
    ).rejects.toThrow("must differ");
  });

  test("adapters publish on loopback only", async () => {
    const commands: string[][] = [];
    const exec: Runner = (cmd) => {
      commands.push(cmd);
      return "127.0.0.1:4321";
    };
    for (const adapter of [composeAdapter(exec), dockerAdapter(exec)]) {
      expect(await adapter.deploy({ service: "s", image: "app:1", env: {} })).toEqual({ url: "http://127.0.0.1:4321" });
    }
    expect(commands.flat()).toContain("127.0.0.1::8080");
    expect(() => loopbackUrl("")).toThrow();
  });
});

describe("cloud run adapter", () => {
  const image = `ghcr.io/xbuka/ec2-sample@sha256:${"a".repeat(64)}`;
  const options = { project: "p", region: "us-central1", runtimeServiceAccount: "run@p" };
  const gcloud = (services: unknown[]) => {
    const commands: string[][] = [];
    const exec: Runner = (cmd) => {
      commands.push(cmd);
      return cmd[3] === "list" ? JSON.stringify(services) : "https://sample.example.test";
    };
    return { commands, exec };
  };
  const ours = [{ metadata: { labels: { "ec2-test": "true" } } }];

  test("deploys a private, labelled, capped service pinned by digest", async () => {
    const { commands, exec } = gcloud([]);
    const adapter = cloudRunAdapter({ ...options, authorize: (url) => ({ authorization: url }) }, exec);
    const result = await adapter.deploy({ service: "s", image, env: { A: "1,2" } });
    expect(result).toEqual({ url: "https://sample.example.test", headers: { authorization: "https://sample.example.test" } });
    const deploy = commands.at(-1)!;
    expect(deploy).toContain("ec2-test=true");
    expect(deploy).toContain("--set-env-vars=^##^A=1,2");
    expect(deploy.join(" ")).toContain("--max-instances 1");
    expect(deploy.join(" ")).not.toContain("allow-unauthenticated");
  });

  test("refuses a tag, so a rollback always names a digest", async () => {
    const { commands, exec } = gcloud([]);
    await expect(cloudRunAdapter(options, exec).deploy({ service: "s", image: "app:1", env: {} })).rejects.toThrow("digest");
    expect(commands).toHaveLength(0);
  });

  test("never touches a service without the test label", async () => {
    const { commands, exec } = gcloud([{ metadata: { labels: {} } }]);
    const adapter = cloudRunAdapter(options, exec);
    await expect(adapter.deploy({ service: "s", image, env: {} })).rejects.toThrow("refusing");
    await expect(adapter.down("s")).rejects.toThrow("refusing");
    expect(commands.every((cmd) => cmd[3] === "list")).toBe(true);
  });

  test("down deletes only a service that exists", async () => {
    const absent = gcloud([]);
    await cloudRunAdapter(options, absent.exec).down("s");
    expect(absent.commands).toHaveLength(1);
    const present = gcloud(ours);
    await cloudRunAdapter(options, present.exec).down("s");
    expect(present.commands.at(-1)).toContain("delete");
  });
});

describe("deploy_smoke_receipt/1 rules", () => {
  const registry = loadSchemaRegistry(join(import.meta.dir, "..", "schemas"));
  const issues = async (change: Record<string, unknown>) => {
    const { result } = await rehearseFake();
    return validateDocument({ ...receiptFor(result), ...change }, "deploy_smoke_receipt.schema.json", registry);
  };

  test("a local swap test can never be ec2_pass", async () => {
    expect((await issues({ receipt_status: "ec2_pass" })).map((i) => i.path)).toContain("$.environment");
  });

  test("ec2_pass needs onboarding under 15 minutes", async () => {
    expect(await issues({ receipt_status: "ec2_pass", environment: "live" })).toEqual([]);
    expect(await issues({ receipt_status: "ec2_pass", environment: "live", onboarding_minutes: 15 })).toHaveLength(1);
  });

  test("a rehearsed rollback names the restored digest", async () => {
    expect(await issues({ rollback_image_digest: null })).toHaveLength(1);
  });
});
