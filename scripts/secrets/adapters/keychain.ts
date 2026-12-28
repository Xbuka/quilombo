/**
 * macOS Keychain adapter (`security find-generic-password`).
 *
 * Ref format: `<service>/<account>` or `<account>` when `config.project` sets
 * the default Keychain service name. Never echoes stdout on error.
 */
import {
  SecretAdapterError,
  defaultCommandRunner,
  type CommandRunner,
  type SecretsConfig,
  type SecretsPort,
} from "../port";

export interface KeychainAdapterDeps {
  runner?: CommandRunner;
  platform?: string;
}

export class KeychainAdapter implements SecretsPort {
  readonly provider = "keychain" as const;
  private readonly defaultService?: string;
  private readonly runner: CommandRunner;
  private readonly platform: string;

  constructor(config: SecretsConfig, deps?: KeychainAdapterDeps) {
    this.defaultService = config.project;
    this.runner = deps?.runner ?? defaultCommandRunner;
    this.platform = deps?.platform ?? process.platform;
  }

  private parseRef(ref: string): { service: string; account: string } {
    const slash = ref.indexOf("/");
    if (slash >= 0) {
      const service = ref.slice(0, slash).trim();
      const account = ref.slice(slash + 1).trim();
      if (!service || !account) {
        throw new SecretAdapterError(
          "CONFIG_ERROR",
          this.provider,
          `invalid keychain ref '${ref}' (expected service/account)`,
          ref,
        );
      }
      return { service, account };
    }
    const service = this.defaultService?.trim() ?? "";
    const account = ref.trim();
    if (!service || !account) {
      throw new SecretAdapterError(
        "CONFIG_ERROR",
        this.provider,
        `keychain ref '${ref}' requires project as service name or service/account format`,
        ref,
      );
    }
    return { service, account };
  }

  resolve(ref: string): string {
    if (this.platform !== "darwin") {
      throw new SecretAdapterError(
        "UNSUPPORTED_PLATFORM",
        this.provider,
        `keychain adapter requires darwin (got '${this.platform}')`,
        ref,
      );
    }
    const { service, account } = this.parseRef(ref);
    const res = this.runner(["security", "find-generic-password", "-w", "-s", service, "-a", account]);
    if (res.exitCode !== 0) {
      if (res.exitCode === 44 || /could not be found/i.test(res.stderr)) {
        throw new SecretAdapterError("NOT_FOUND", this.provider, `keychain item not found for ref '${ref}'`, ref);
      }
      throw new SecretAdapterError(
        "ADAPTER_ERROR",
        this.provider,
        `keychain lookup failed for ref '${ref}' (exit ${res.exitCode})`,
        ref,
      );
    }
    const value = res.stdout.replace(/\r?\n$/, "");
    if (!value) {
      throw new SecretAdapterError("NOT_FOUND", this.provider, `keychain item is empty for ref '${ref}'`, ref);
    }
    return value;
  }
}
