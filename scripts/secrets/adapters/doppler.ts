/**
 * Doppler CLI adapter (`doppler secrets get <ref> --plain`).
 *
 * Requires `project` and `config` in `secrets_config/1`. Never echoes stdout on error.
 */
import {
  SecretAdapterError,
  defaultCommandRunner,
  type CommandRunner,
  type SecretsConfig,
  type SecretsPort,
} from "../port";

export interface DopplerAdapterDeps {
  runner?: CommandRunner;
}

export class DopplerAdapter implements SecretsPort {
  readonly provider = "doppler" as const;
  private readonly project: string;
  private readonly dopplerConfig: string;
  private readonly runner: CommandRunner;

  constructor(config: SecretsConfig, deps?: DopplerAdapterDeps) {
    this.project = config.project?.trim() ?? "";
    this.dopplerConfig = config.config?.trim() ?? "";
    this.runner = deps?.runner ?? defaultCommandRunner;
  }

  resolve(ref: string): string {
    if (!this.project || !this.dopplerConfig) {
      throw new SecretAdapterError(
        "CONFIG_ERROR",
        this.provider,
        "doppler adapter requires both project and config in secrets_config/1",
        ref,
      );
    }
    const res = this.runner([
      "doppler",
      "secrets",
      "get",
      ref,
      "--plain",
      "--project",
      this.project,
      "--config",
      this.dopplerConfig,
    ]);
    if (res.exitCode !== 0) {
      if (/not found|could not find/i.test(res.stderr)) {
        throw new SecretAdapterError("NOT_FOUND", this.provider, `doppler secret not found for ref '${ref}'`, ref);
      }
      throw new SecretAdapterError(
        "ADAPTER_ERROR",
        this.provider,
        `doppler lookup failed for ref '${ref}' (exit ${res.exitCode})`,
        ref,
      );
    }
    const value = res.stdout.replace(/\r?\n$/, "");
    if (!value) {
      throw new SecretAdapterError("NOT_FOUND", this.provider, `doppler secret is empty for ref '${ref}'`, ref);
    }
    return value;
  }
}
