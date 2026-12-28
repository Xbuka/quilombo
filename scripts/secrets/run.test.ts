import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main as cliMain } from "../secrets_run";
import { SecretAdapterError, type SecretsConfig, type SecretsPort } from "./port";
import { REDACTED } from "./redact";
import { runWithSecrets, type SpawnedProcess } from "./run";

function makeChunkedStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

function makeFakeAdapter(values: Record<string, string>, failWith?: SecretAdapterError): SecretsPort & { cleared: boolean } {
  const state = {
    provider: "github_env" as const,
    cleared: false,
    resolve(ref: string): string {
      if (failWith) throw failWith;
      const val = values[ref];
      if (!val) throw new SecretAdapterError("NOT_FOUND", "github_env", `missing ${ref}`, ref);
      return val;
    },
    clear(): void {
      state.cleared = true;
    },
  };
  return state;
}

describe("runWithSecrets & secrets_run CLI", () => {
  test("redacts sentinel secret across stdout, stderr, and split chunks", async () => {
    const sentinel = "BOIUNA-LIVE-SENTINEL-7741";
    const config: SecretsConfig = {
      schema_version: "secrets_config/1",
      provider: "github_env",
      bindings: [{ env: "API_TOKEN", ref: "API_TOKEN" }],
      redact_stdout: true,
    };
    const adapter = makeFakeAdapter({ API_TOKEN: sentinel });
    let stdout = "";
    let stderr = "";
    const result = await runWithSecrets({
      config,
      adapter,
      command: ["echo"],
      spawner: (): SpawnedProcess => ({
        stdout: makeChunkedStream(["echo ", sentinel.slice(0, 10), sentinel.slice(10), "\n"]),
        stderr: makeChunkedStream([`err=${sentinel}\n`]),
        exited: Promise.resolve(0),
      }),
      onStdout: (c) => {
        stdout += c;
      },
      onStderr: (c) => {
        stderr += c;
      },
    });
    expect(result).toEqual({ exitCode: 0, spawned: true });
    expect(adapter.cleared).toBe(true);
    expect(stdout).toBe(`echo ${REDACTED}\n`);
    expect(stderr).toBe(`err=${REDACTED}\n`);
    expect(stdout).not.toContain(sentinel);
    expect(stderr).not.toContain(sentinel);
  });

  test("aborts before spawning child on missing required binding or adapter error", async () => {
    let spawnCount = 0;
    const config: SecretsConfig = {
      schema_version: "secrets_config/1",
      provider: "github_env",
      bindings: [
        { env: "PRESENT", ref: "PRESENT" },
        { env: "MISSING_REQ", ref: "MISSING_REQ" },
      ],
      redact_stdout: true,
    };
    const sentinel = "BOIUNA-ABORT-SENTINEL-33";
    const adapter = makeFakeAdapter({ PRESENT: sentinel });
    const res1 = await runWithSecrets({
      config,
      adapter,
      command: ["should-not-run"],
      spawner: () => {
        spawnCount += 1;
        throw new Error("must not spawn");
      },
    });
    expect(res1.spawned).toBe(false);
    expect(res1.exitCode).toBe(1);
    expect(adapter.cleared).toBe(true);
    expect(res1.error ?? "").not.toContain(sentinel);
    expect(spawnCount).toBe(0);

    const errAdapter = makeFakeAdapter(
      {},
      new SecretAdapterError("PLAINTEXT_REFUSED", "local_vault", "refused plaintext vault"),
    );
    const res2 = await runWithSecrets({
      config,
      adapter: errAdapter,
      command: ["should-not-run"],
      spawner: () => {
        spawnCount += 1;
        throw new Error("must not spawn");
      },
    });
    expect(res2.spawned).toBe(false);
    expect(res2.exitCode).toBe(1);
    expect(errAdapter.cleared).toBe(true);
    expect(spawnCount).toBe(0);
  });

  test("skips missing optional binding and still spawns child", async () => {
    const config: SecretsConfig = {
      schema_version: "secrets_config/1",
      provider: "github_env",
      bindings: [{ env: "OPTIONAL_KEY", ref: "OPTIONAL_KEY", required: false }],
      redact_stdout: true,
    };
    let capturedEnv: Record<string, string | undefined> = {};
    const res = await runWithSecrets({
      config,
      adapter: makeFakeAdapter({}),
      command: ["noop"],
      baseEnv: { SAFE: "1" },
      spawner: (_cmd, env) => {
        capturedEnv = env;
        return { stdout: makeChunkedStream(["ok"]), stderr: makeChunkedStream([]), exited: Promise.resolve(0) };
      },
      onStdout: () => {},
      onStderr: () => {},
    });
    expect(res).toEqual({ exitCode: 0, spawned: true });
    expect("OPTIONAL_KEY" in capturedEnv).toBe(false);
    expect(capturedEnv.SAFE).toBe("1");
  });

  test("CLI --check validates good config and rejects invalid config", async () => {
    const dir = mkdtempSync(join(tmpdir(), "secrets-cli-"));
    try {
      const good = join(dir, "good.yaml");
      writeFileSync(
        good,
        [
          "schema_version: secrets_config/1",
          "provider: github_env",
          "bindings:",
          "  - env: API_TOKEN",
          "    ref: API_TOKEN",
          "redact_stdout: true",
          "",
        ].join("\n"),
      );
      expect(await cliMain(["--config", good, "--check"])).toBe(0);

      const bad = join(dir, "bad.yaml");
      writeFileSync(
        bad,
        [
          "schema_version: secrets_config/1",
          "provider: github_env",
          "bindings:",
          "  - env: API_TOKEN",
          "    ref: API_TOKEN",
          "    value: inline-forbidden",
          "redact_stdout: true",
          "",
        ].join("\n"),
      );
      expect(await cliMain(["--config", bad, "--check"])).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
