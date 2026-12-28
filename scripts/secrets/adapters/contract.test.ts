import { describe, expect, test } from "bun:test";
import { SecretAdapterError, type CommandRunner, type SecretsConfig } from "../port";
import { createAdapter, type AdapterDeps } from "../registry";
import { runWithSecrets, type SpawnedProcess } from "../run";
import { AGE_ARMORED_HEADER, AGE_BINARY_HEADER, type VaultFs } from "./local_vault";

const SENTINEL_TOKEN = ["fixture", "swap", "tok", "value"].join("-");
const SENTINEL_DB = ["postgres://fixture:db", "127.0.0.1:5432/app"].join("@");

const SHARED_BINDINGS = [
  { env: "API_TOKEN", ref: "API_TOKEN" },
  { env: "DB_URL", ref: "DB_URL" },
  { env: "OPT_FLAG", ref: "OPT_FLAG", required: false },
];

function makeStream(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
}

function makeFakeVaultFs(opts: {
  header: string;
  vaultMode?: number;
  identityMode?: number;
  vaultExists?: boolean;
  identityExists?: boolean;
}): VaultFs {
  return {
    existsSync: (p) =>
      p.endsWith(".age") ? (opts.vaultExists ?? true) : (opts.identityExists ?? true),
    statSync: (p) => ({
      mode: p.endsWith(".age") ? (opts.vaultMode ?? 0o100600) : (opts.identityMode ?? 0o100600),
    }),
    readFileSync: () => new TextEncoder().encode(`${opts.header}\nencrypted-payload\n`),
  };
}

function makeScenario(provider: SecretsConfig["provider"]): {
  config: SecretsConfig;
  deps: AdapterDeps;
  calls: string[][];
} {
  const calls: string[][] = [];
  if (provider === "keychain") {
    const runner: CommandRunner = (cmd) => {
      calls.push(cmd);
      const ref = cmd[cmd.indexOf("-a") + 1];
      if (ref === "API_TOKEN") return { exitCode: 0, stdout: `${SENTINEL_TOKEN}\n`, stderr: "" };
      if (ref === "DB_URL") return { exitCode: 0, stdout: `${SENTINEL_DB}\n`, stderr: "" };
      return { exitCode: 44, stdout: "", stderr: "The specified item could not be found in the keychain." };
    };
    return {
      config: {
        schema_version: "secrets_config/1",
        provider: "keychain",
        project: "boiuna",
        bindings: SHARED_BINDINGS,
        redact_stdout: true,
      },
      deps: { runner, platform: "darwin" },
      calls,
    };
  }
  if (provider === "doppler") {
    const runner: CommandRunner = (cmd) => {
      calls.push(cmd);
      const ref = cmd[3];
      if (ref === "API_TOKEN") return { exitCode: 0, stdout: `${SENTINEL_TOKEN}\n`, stderr: "" };
      if (ref === "DB_URL") return { exitCode: 0, stdout: `${SENTINEL_DB}\n`, stderr: "" };
      return { exitCode: 1, stdout: "", stderr: "Could not find secret OPT_FLAG" };
    };
    return {
      config: {
        schema_version: "secrets_config/1",
        provider: "doppler",
        project: "boiuna",
        config: "dev",
        bindings: SHARED_BINDINGS,
        redact_stdout: true,
      },
      deps: { runner },
      calls,
    };
  }
  if (provider === "local_vault") {
    const runner: CommandRunner = (cmd) => {
      calls.push(cmd);
      return {
        exitCode: 0,
        stdout: `# comment\nAPI_TOKEN="${SENTINEL_TOKEN}"\nDB_URL='${SENTINEL_DB}'\n`,
        stderr: "",
      };
    };
    return {
      config: {
        schema_version: "secrets_config/1",
        provider: "local_vault",
        config: "/var/tmp/boiuna-test.age",
        bindings: SHARED_BINDINGS,
        redact_stdout: true,
      },
      deps: {
        runner,
        env: { BOIUNA_AGE_IDENTITY: "/var/tmp/boiuna-test.key" },
        fs: makeFakeVaultFs({ header: AGE_ARMORED_HEADER }),
      },
      calls,
    };
  }
  return {
    config: {
      schema_version: "secrets_config/1",
      provider: "github_env",
      bindings: SHARED_BINDINGS,
      redact_stdout: true,
    },
    deps: {
      env: { API_TOKEN: SENTINEL_TOKEN, DB_URL: SENTINEL_DB },
    },
    calls,
  };
}

describe("SecretsPort shared adapter contract (EC-2)", () => {
  test("swapping only provider yields identical child environment across all 4 adapters", async () => {
    const observed: Record<string, { API_TOKEN?: string; DB_URL?: string; OPT_FLAG?: string }> = {};
    for (const provider of ["keychain", "doppler", "local_vault", "github_env"] as const) {
      const { config, deps } = makeScenario(provider);
      const adapter = createAdapter(config, deps);
      let capturedEnv: Record<string, string | undefined> = {};
      const result = await runWithSecrets({
        config,
        adapter,
        command: ["noop"],
        baseEnv: { PATH: "/usr/bin" },
        spawner: (_cmd, env): SpawnedProcess => {
          capturedEnv = env;
          return { stdout: makeStream("ok"), stderr: makeStream(""), exited: Promise.resolve(0) };
        },
        onStdout: () => {},
        onStderr: () => {},
      });
      expect(result).toEqual({ exitCode: 0, spawned: true });
      observed[provider] = {
        API_TOKEN: capturedEnv.API_TOKEN,
        DB_URL: capturedEnv.DB_URL,
        OPT_FLAG: capturedEnv.OPT_FLAG,
      };
    }

    const expected = { API_TOKEN: SENTINEL_TOKEN, DB_URL: SENTINEL_DB, OPT_FLAG: undefined };
    expect(observed.keychain).toEqual(expected);
    expect(observed.doppler).toEqual(expected);
    expect(observed.local_vault).toEqual(expected);
    expect(observed.github_env).toEqual(expected);
  });

  test("local_vault refuses plaintext files before invoking age", () => {
    let runnerCalls = 0;
    const config: SecretsConfig = {
      schema_version: "secrets_config/1",
      provider: "local_vault",
      config: "/var/tmp/plaintext.age",
      bindings: [{ env: "API_TOKEN", ref: "API_TOKEN" }],
      redact_stdout: true,
    };
    const adapter = createAdapter(config, {
      env: { BOIUNA_AGE_IDENTITY: "/var/tmp/id.key" },
      fs: makeFakeVaultFs({ header: "API_TOKEN=not-encrypted" }),
      runner: () => {
        runnerCalls += 1;
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    expect(() => adapter.resolve("API_TOKEN")).toThrow(SecretAdapterError);
    try {
      adapter.resolve("API_TOKEN");
    } catch (err) {
      expect((err as SecretAdapterError).code).toBe("PLAINTEXT_REFUSED");
    }
    expect(runnerCalls).toBe(0);
  });

  test("local_vault refuses loose permissions, missing identity, and wipes cache on clear()", () => {
    const baseCfg: SecretsConfig = {
      schema_version: "secrets_config/1",
      provider: "local_vault",
      config: "/var/tmp/secret.age",
      bindings: [{ env: "API_TOKEN", ref: "API_TOKEN" }],
      redact_stdout: true,
    };
    const looseVault = createAdapter(baseCfg, {
      env: { BOIUNA_AGE_IDENTITY: "/var/tmp/id.key" },
      fs: makeFakeVaultFs({ header: AGE_BINARY_HEADER, vaultMode: 0o100644 }),
    });
    expect(() => looseVault.resolve("API_TOKEN")).toThrow(/permissions are too open/);

    const looseKey = createAdapter(baseCfg, {
      env: { BOIUNA_AGE_IDENTITY: "/var/tmp/id.key" },
      fs: makeFakeVaultFs({ header: AGE_BINARY_HEADER, identityMode: 0o100640 }),
    });
    expect(() => looseKey.resolve("API_TOKEN")).toThrow(/permissions are too open/);

    const missingKey = createAdapter(baseCfg, {
      env: {},
      fs: makeFakeVaultFs({ header: AGE_BINARY_HEADER }),
    });
    expect(() => missingKey.resolve("API_TOKEN")).toThrow(/BOIUNA_AGE_IDENTITY/);

    let calls = 0;
    const binaryVault = createAdapter(baseCfg, {
      env: { BOIUNA_AGE_IDENTITY: "/var/tmp/id.key" },
      fs: makeFakeVaultFs({ header: AGE_BINARY_HEADER }),
      runner: () => {
        calls += 1;
        return { exitCode: 0, stdout: JSON.stringify({ API_TOKEN: SENTINEL_TOKEN }), stderr: "" };
      },
    });
    expect(binaryVault.resolve("API_TOKEN")).toBe(SENTINEL_TOKEN);
    expect(binaryVault.resolve("API_TOKEN")).toBe(SENTINEL_TOKEN);
    expect(calls).toBe(1);
    binaryVault.clear?.();
    expect(binaryVault.resolve("API_TOKEN")).toBe(SENTINEL_TOKEN);
    expect(calls).toBe(2);
  });

  test("keychain, doppler, and github_env fail closed with typed errors", () => {
    const nonDarwin = createAdapter(
      {
        schema_version: "secrets_config/1",
        provider: "keychain",
        project: "boiuna",
        bindings: [{ env: "API_TOKEN", ref: "api" }],
        redact_stdout: true,
      },
      { platform: "linux" },
    );
    try {
      nonDarwin.resolve("api");
      throw new Error("expected failure");
    } catch (err) {
      expect((err as SecretAdapterError).code).toBe("UNSUPPORTED_PLATFORM");
    }

    const badDoppler = createAdapter({
      schema_version: "secrets_config/1",
      provider: "doppler",
      bindings: [{ env: "API_TOKEN", ref: "api" }],
      redact_stdout: true,
    });
    try {
      badDoppler.resolve("api");
      throw new Error("expected failure");
    } catch (err) {
      expect((err as SecretAdapterError).code).toBe("CONFIG_ERROR");
    }

    const missingEnv = createAdapter(
      {
        schema_version: "secrets_config/1",
        provider: "github_env",
        bindings: [{ env: "API_TOKEN", ref: "API_TOKEN" }],
        redact_stdout: true,
      },
      { env: { API_TOKEN: "" } },
    );
    try {
      missingEnv.resolve("API_TOKEN");
      throw new Error("expected failure");
    } catch (err) {
      expect((err as SecretAdapterError).code).toBe("NOT_FOUND");
    }
  });
});
