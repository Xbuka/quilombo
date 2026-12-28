/**
 * `age`-encrypted local vault adapter (strictly NO plaintext dotenv files).
 *
 * Vault path comes from `config.config` or `BOIUNA_VAULT_PATH`.
 * Identity file path comes from `BOIUNA_AGE_IDENTITY` (never a passphrase env/arg).
 * Both files must have strict permissions (`(mode & 0o077) === 0`) and the vault
 * must start with a valid `age` header before `age -d` is invoked in memory.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import {
  SecretAdapterError,
  defaultCommandRunner,
  type CommandRunner,
  type SecretsConfig,
  type SecretsPort,
} from "../port";

export const AGE_BINARY_HEADER = "age-encryption.org/v1";
export const AGE_ARMORED_HEADER = "-----BEGIN AGE ENCRYPTED FILE-----";

export interface VaultFs {
  existsSync(path: string): boolean;
  statSync(path: string): { mode: number };
  readFileSync(path: string): Uint8Array;
}

export interface LocalVaultAdapterDeps {
  runner?: CommandRunner;
  env?: Record<string, string | undefined>;
  fs?: VaultFs;
}

const defaultVaultFs: VaultFs = {
  existsSync,
  statSync: (p) => ({ mode: statSync(p).mode }),
  readFileSync: (p) => readFileSync(p),
};

function hasAgeHeader(bytes: Uint8Array): boolean {
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 64));
  return head.startsWith(AGE_BINARY_HEADER) || head.startsWith(AGE_ARMORED_HEADER);
}

function parseDecryptedVault(payload: string): Map<string, string> {
  const entries = new Map<string, string>();
  const trimmed = payload.trim();
  if (!trimmed) return entries;
  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new SecretAdapterError("ADAPTER_ERROR", "local_vault", "decrypted vault JSON is malformed");
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new SecretAdapterError("ADAPTER_ERROR", "local_vault", "decrypted vault JSON must be a flat object");
    }
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v !== "string") {
        throw new SecretAdapterError("ADAPTER_ERROR", "local_vault", `vault entry '${k}' must be a string`);
      }
      entries.set(k, v);
    }
    return entries;
  }

  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) {
      throw new SecretAdapterError("ADAPTER_ERROR", "local_vault", "decrypted vault line must be KEY=VALUE");
    }
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1);
    if (
      val.length >= 2 &&
      ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
    ) {
      val = val.slice(1, -1);
    }
    entries.set(key, val);
  }
  return entries;
}

export class LocalVaultAdapter implements SecretsPort {
  readonly provider = "local_vault" as const;
  private readonly vaultPath: string;
  private readonly identityPath: string;
  private readonly runner: CommandRunner;
  private readonly fs: VaultFs;
  private cache: Map<string, string> | null = null;

  constructor(config: SecretsConfig, deps?: LocalVaultAdapterDeps) {
    const env = deps?.env ?? process.env;
    this.vaultPath = config.config?.trim() || env.BOIUNA_VAULT_PATH?.trim() || "";
    this.identityPath = env.BOIUNA_AGE_IDENTITY?.trim() || "";
    this.runner = deps?.runner ?? defaultCommandRunner;
    this.fs = deps?.fs ?? defaultVaultFs;
  }

  private assertStrictFile(path: string, label: string, ref: string): void {
    if (!this.fs.existsSync(path)) {
      throw new SecretAdapterError("NOT_FOUND", this.provider, `${label} file does not exist`, ref);
    }
    const mode = this.fs.statSync(path).mode & 0o777;
    if ((mode & 0o077) !== 0) {
      throw new SecretAdapterError(
        "PERMISSION_ERROR",
        this.provider,
        `${label} file permissions are too open (${mode.toString(8)}); require 0600 or stricter`,
        ref,
      );
    }
  }

  private loadEntries(ref: string): Map<string, string> {
    if (this.cache !== null) return this.cache;
    if (!this.vaultPath) {
      throw new SecretAdapterError(
        "CONFIG_ERROR",
        this.provider,
        "local_vault requires config (vault path) or BOIUNA_VAULT_PATH",
        ref,
      );
    }
    if (!this.identityPath) {
      throw new SecretAdapterError(
        "CONFIG_ERROR",
        this.provider,
        "local_vault requires BOIUNA_AGE_IDENTITY pointing to a 0600 age identity file",
        ref,
      );
    }
    this.assertStrictFile(this.vaultPath, "vault", ref);
    this.assertStrictFile(this.identityPath, "age identity", ref);

    const rawBytes = this.fs.readFileSync(this.vaultPath);
    if (!hasAgeHeader(rawBytes)) {
      throw new SecretAdapterError(
        "PLAINTEXT_REFUSED",
        this.provider,
        "local_vault refuses unencrypted files; expected an age-encrypted vault",
        ref,
      );
    }

    const res = this.runner(["age", "-d", "-i", this.identityPath, this.vaultPath]);
    if (res.exitCode !== 0) {
      throw new SecretAdapterError(
        "ADAPTER_ERROR",
        this.provider,
        `age decryption failed (exit ${res.exitCode})`,
        ref,
      );
    }
    this.cache = parseDecryptedVault(res.stdout);
    return this.cache;
  }

  resolve(ref: string): string {
    const entries = this.loadEntries(ref);
    const value = entries.get(ref);
    if (value === undefined || value.length === 0) {
      throw new SecretAdapterError("NOT_FOUND", this.provider, `vault entry not found for ref '${ref}'`, ref);
    }
    return value;
  }

  clear(): void {
    if (this.cache !== null) {
      this.cache.clear();
      this.cache = null;
    }
  }
}
