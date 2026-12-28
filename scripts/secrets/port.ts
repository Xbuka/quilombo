/**
 * Pure Hexagonal Port contract for Boiuna `secrets run`.
 *
 * Adapters resolve opaque secret references strictly in memory and never echo
 * values into logs, errors, or stdout.
 */

export type SecretsProvider = "keychain" | "doppler" | "local_vault" | "github_env";

export const SECRETS_PROVIDERS: readonly SecretsProvider[] = [
  "keychain",
  "doppler",
  "local_vault",
  "github_env",
];

export interface SecretBinding {
  env: string;
  ref: string;
  required?: boolean;
}

export interface SecretsConfig {
  schema_version: "secrets_config/1";
  provider: SecretsProvider;
  project?: string;
  config?: string;
  bindings: SecretBinding[];
  redact_stdout: true;
}

export interface SecretsPort {
  readonly provider: SecretsProvider;
  resolve(ref: string): Promise<string> | string;
  clear?(): void;
}

export type SecretErrorCode =
  | "CONFIG_ERROR"
  | "NOT_FOUND"
  | "ADAPTER_ERROR"
  | "PERMISSION_ERROR"
  | "PLAINTEXT_REFUSED"
  | "UNSUPPORTED_PLATFORM";

export class SecretAdapterError extends Error {
  readonly code: SecretErrorCode;
  readonly provider: SecretsProvider | "config";
  readonly ref?: string;

  constructor(
    code: SecretErrorCode,
    provider: SecretsProvider | "config",
    message: string,
    ref?: string,
  ) {
    super(message);
    this.name = "SecretAdapterError";
    this.code = code;
    this.provider = provider;
    this.ref = ref;
  }
}

export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface CommandOptions {
  stdin?: string;
  env?: Record<string, string | undefined>;
}

export type CommandRunner = (cmd: string[], opts?: CommandOptions) => CommandResult;

/** Default synchronous command runner backed by Bun.spawnSync with piped streams. */
export const defaultCommandRunner: CommandRunner = (cmd, opts) => {
  try {
    const proc = Bun.spawnSync(cmd, {
      stdin: opts?.stdin !== undefined ? Buffer.from(opts.stdin) : "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: opts?.env,
    });
    return {
      exitCode: proc.exitCode ?? 1,
      stdout: proc.stdout.toString(),
      stderr: proc.stderr.toString(),
    };
  } catch (err) {
    return {
      exitCode: 127,
      stdout: "",
      stderr: err instanceof Error ? err.message : String(err),
    };
  }
};
