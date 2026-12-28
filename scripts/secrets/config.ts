/**
 * Fail-closed config loader and validator for `secrets_config/1`.
 *
 * Validates against `schemas/secrets_config.schema.json` and explicitly rejects
 * inline secret values, unknown providers, duplicate env targets, and any
 * configuration where `redact_stdout` is not strictly `true`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  SECRETS_PROVIDERS,
  SecretAdapterError,
  type SecretBinding,
  type SecretsConfig,
  type SecretsProvider,
} from "./port";

export const DEFAULT_SECRETS_SCHEMA_PATH = join(
  import.meta.dir,
  "../../schemas/secrets_config.schema.json",
);

const FORBIDDEN_INLINE_KEYS = new Set(["value", "secret", "token", "password", "plaintext"]);
const ALLOWED_ROOT_KEYS = new Set([
  "schema_version",
  "provider",
  "project",
  "config",
  "bindings",
  "redact_stdout",
]);
const ALLOWED_BINDING_KEYS = new Set(["env", "ref", "required"]);
const DEFAULT_ENV_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;

interface SecretsSchemaShape {
  required?: string[];
  properties?: {
    schema_version?: { const?: string };
    provider?: { enum?: string[] };
    bindings?: {
      minItems?: number;
      items?: {
        properties?: {
          env?: { pattern?: string };
        };
      };
    };
    redact_stdout?: { const?: boolean };
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function configError(message: string): SecretAdapterError {
  return new SecretAdapterError("CONFIG_ERROR", "config", message);
}

function loadSchema(schemaPath: string): SecretsSchemaShape {
  let raw: string;
  try {
    raw = readFileSync(schemaPath, "utf8");
  } catch {
    throw configError("failed to read secrets_config schema");
  }
  const parsed: unknown = JSON.parse(raw);
  if (!isPlainObject(parsed)) {
    throw configError("invalid secrets_config schema document");
  }
  return parsed as SecretsSchemaShape;
}

/** Validate a parsed `secrets_config/1` object fail-closed against the canonical schema. */
export function validateSecretsConfig(
  data: unknown,
  schemaPath = DEFAULT_SECRETS_SCHEMA_PATH,
): SecretsConfig {
  const schema = loadSchema(schemaPath);
  if (!isPlainObject(data)) {
    throw configError("secrets config must be an object");
  }

  for (const key of Object.keys(data)) {
    if (FORBIDDEN_INLINE_KEYS.has(key.toLowerCase())) {
      throw configError(`inline secret key '${key}' is forbidden in secrets config`);
    }
    if (!ALLOWED_ROOT_KEYS.has(key)) {
      throw configError(`unexpected property '${key}' in secrets config`);
    }
  }

  for (const req of schema.required ?? ["schema_version", "provider", "bindings", "redact_stdout"]) {
    if (!(req in data)) {
      throw configError(`missing required property '${req}'`);
    }
  }

  const expectedVersion = schema.properties?.schema_version?.const ?? "secrets_config/1";
  if (data.schema_version !== expectedVersion) {
    throw configError(`schema_version must be '${expectedVersion}'`);
  }

  const allowedProviders = schema.properties?.provider?.enum ?? [...SECRETS_PROVIDERS];
  if (typeof data.provider !== "string" || !allowedProviders.includes(data.provider)) {
    throw configError(`unknown provider '${String(data.provider)}'`);
  }

  const expectedRedact = schema.properties?.redact_stdout?.const ?? true;
  if (data.redact_stdout !== expectedRedact) {
    throw configError("redact_stdout must be strictly true");
  }

  if (data.project !== undefined && (typeof data.project !== "string" || data.project.length === 0)) {
    throw configError("project must be a non-empty string");
  }

  if (data.config !== undefined && (typeof data.config !== "string" || data.config.length === 0)) {
    throw configError("config must be a non-empty string");
  }

  const minItems = schema.properties?.bindings?.minItems ?? 1;
  if (!Array.isArray(data.bindings) || data.bindings.length < minItems) {
    throw configError(`bindings must be an array with at least ${minItems} item(s)`);
  }

  const envPatternRaw = schema.properties?.bindings?.items?.properties?.env?.pattern;
  const envPattern = envPatternRaw ? new RegExp(envPatternRaw) : DEFAULT_ENV_PATTERN;
  const seenEnv = new Set<string>();
  const bindings: SecretBinding[] = [];

  for (let idx = 0; idx < data.bindings.length; idx++) {
    const item = data.bindings[idx];
    if (!isPlainObject(item)) {
      throw configError(`bindings[${idx}] must be an object`);
    }
    for (const key of Object.keys(item)) {
      if (FORBIDDEN_INLINE_KEYS.has(key.toLowerCase())) {
        throw configError(`inline secret key '${key}' is forbidden in bindings[${idx}]`);
      }
      if (!ALLOWED_BINDING_KEYS.has(key)) {
        throw configError(`unexpected property '${key}' in bindings[${idx}]`);
      }
    }
    if (typeof item.env !== "string" || !envPattern.test(item.env)) {
      throw configError(`bindings[${idx}].env must match ${envPattern.source}`);
    }
    if (seenEnv.has(item.env)) {
      throw configError(`duplicate binding env '${item.env}'`);
    }
    seenEnv.add(item.env);

    if (typeof item.ref !== "string" || item.ref.length === 0) {
      throw configError(`bindings[${idx}].ref must be a non-empty string`);
    }
    if (item.required !== undefined && typeof item.required !== "boolean") {
      throw configError(`bindings[${idx}].required must be a boolean`);
    }

    const binding: SecretBinding = { env: item.env, ref: item.ref };
    if (item.required !== undefined) {
      binding.required = item.required;
    }
    bindings.push(binding);
  }

  const result: SecretsConfig = {
    schema_version: "secrets_config/1",
    provider: data.provider as SecretsProvider,
    bindings,
    redact_stdout: true,
  };
  if (typeof data.project === "string") result.project = data.project;
  if (typeof data.config === "string") result.config = data.config;
  return result;
}

/** Parse JSON or YAML config text and validate it against `secrets_config/1`. */
export function parseSecretsConfig(
  raw: string,
  source = "<memory>",
  schemaPath = DEFAULT_SECRETS_SCHEMA_PATH,
): SecretsConfig {
  let parsed: unknown;
  try {
    parsed = Bun.YAML.parse(raw);
  } catch {
    throw configError(`failed to parse secrets config '${source}'`);
  }
  return validateSecretsConfig(parsed, schemaPath);
}

/** Read and validate a `secrets_config/1` JSON or YAML file from disk. */
export function loadSecretsConfig(
  filePath: string,
  schemaPath = DEFAULT_SECRETS_SCHEMA_PATH,
): SecretsConfig {
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    throw configError(`failed to read secrets config file '${filePath}'`);
  }
  return parseSecretsConfig(raw, filePath, schemaPath);
}
