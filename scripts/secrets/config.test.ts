import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_SECRETS_SCHEMA_PATH,
  parseSecretsConfig,
  validateSecretsConfig,
} from "./config";
import { SecretAdapterError } from "./port";

function expectConfigError(fn: () => unknown, pattern: RegExp): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(SecretAdapterError);
  expect((caught as SecretAdapterError).code).toBe("CONFIG_ERROR");
  expect((caught as SecretAdapterError).message).toMatch(pattern);
}

describe("secrets_config/1 loader & validator", () => {
  test("accepts valid JSON and YAML configs", () => {
    const jsonCfg = parseSecretsConfig(
      JSON.stringify({
        schema_version: "secrets_config/1",
        provider: "keychain",
        project: "boiuna",
        bindings: [{ env: "API_TOKEN", ref: "api-token" }],
        redact_stdout: true,
      }),
    );
    expect(jsonCfg.provider).toBe("keychain");
    expect(jsonCfg.bindings).toEqual([{ env: "API_TOKEN", ref: "api-token" }]);

    const yamlCfg = parseSecretsConfig(`
schema_version: secrets_config/1
provider: doppler
project: boiuna
config: dev
bindings:
  - env: API_TOKEN
    ref: API_TOKEN
  - env: OPT_FLAG
    ref: OPT_FLAG
    required: false
redact_stdout: true
`);
    expect(yamlCfg.provider).toBe("doppler");
    expect(yamlCfg.bindings).toHaveLength(2);
    expect(yamlCfg.bindings[1].required).toBe(false);
  });

  test("local schema matches lago/schemas/secrets_config.schema.json byte-for-byte", () => {
    const lagoSchema = join(import.meta.dir, "../../../lago/schemas/secrets_config.schema.json");
    if (!existsSync(lagoSchema)) return;
    expect(readFileSync(DEFAULT_SECRETS_SCHEMA_PATH, "utf8")).toBe(readFileSync(lagoSchema, "utf8"));
  });

  test("rejects inline secret values at root or binding level", () => {
    expectConfigError(
      () =>
        validateSecretsConfig({
          schema_version: "secrets_config/1",
          provider: "keychain",
          secret: "sentinel-inline-root",
          bindings: [{ env: "API_TOKEN", ref: "api-token" }],
          redact_stdout: true,
        }),
      /inline secret key 'secret'/,
    );
    expectConfigError(
      () =>
        validateSecretsConfig({
          schema_version: "secrets_config/1",
          provider: "local_vault",
          bindings: [{ env: "API_TOKEN", ref: "api-token", value: "sentinel-inline-item" }],
          redact_stdout: true,
        }),
      /inline secret key 'value'/,
    );
    expectConfigError(
      () =>
        validateSecretsConfig({
          schema_version: "secrets_config/1",
          provider: "github_env",
          bindings: [{ env: "API_TOKEN", ref: "api-token", token: "sentinel-inline-tok" }],
          redact_stdout: true,
        }),
      /inline secret key 'token'/,
    );
  });

  test("rejects unknown providers, wrong schema_version, and redact_stdout !== true", () => {
    expectConfigError(
      () =>
        validateSecretsConfig({
          schema_version: "secrets_config/1",
          provider: "plaintext_env",
          bindings: [{ env: "API_TOKEN", ref: "api-token" }],
          redact_stdout: true,
        }),
      /unknown provider/,
    );
    expectConfigError(
      () =>
        validateSecretsConfig({
          schema_version: "secrets_config/9",
          provider: "keychain",
          bindings: [{ env: "API_TOKEN", ref: "api-token" }],
          redact_stdout: true,
        }),
      /schema_version/,
    );
    expectConfigError(
      () =>
        validateSecretsConfig({
          schema_version: "secrets_config/1",
          provider: "keychain",
          bindings: [{ env: "API_TOKEN", ref: "api-token" }],
          redact_stdout: false,
        }),
      /redact_stdout must be strictly true/,
    );
    expectConfigError(
      () =>
        validateSecretsConfig({
          schema_version: "secrets_config/1",
          provider: "keychain",
          bindings: [{ env: "API_TOKEN", ref: "api-token" }],
        }),
      /missing required property 'redact_stdout'/,
    );
  });

  test("rejects empty bindings, invalid env names, duplicate envs, and extra keys", () => {
    expectConfigError(
      () =>
        validateSecretsConfig({
          schema_version: "secrets_config/1",
          provider: "keychain",
          bindings: [],
          redact_stdout: true,
        }),
      /at least 1/,
    );
    expectConfigError(
      () =>
        validateSecretsConfig({
          schema_version: "secrets_config/1",
          provider: "keychain",
          bindings: [{ env: "bad_lower", ref: "x" }],
          redact_stdout: true,
        }),
      /env must match/,
    );
    expectConfigError(
      () =>
        validateSecretsConfig({
          schema_version: "secrets_config/1",
          provider: "keychain",
          bindings: [
            { env: "API_TOKEN", ref: "a" },
            { env: "API_TOKEN", ref: "b" },
          ],
          redact_stdout: true,
        }),
      /duplicate binding env/,
    );
    expectConfigError(
      () =>
        validateSecretsConfig({
          schema_version: "secrets_config/1",
          provider: "keychain",
          extra_key: 1,
          bindings: [{ env: "API_TOKEN", ref: "a" }],
          redact_stdout: true,
        }),
      /unexpected property 'extra_key'/,
    );
  });
});
