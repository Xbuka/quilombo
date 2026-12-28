/**
 * Provider registry wiring `secrets_config/1` to swappable `SecretsPort` adapters.
 */
import { DopplerAdapter } from "./adapters/doppler";
import { GithubEnvAdapter } from "./adapters/github_env";
import { KeychainAdapter } from "./adapters/keychain";
import { LocalVaultAdapter, type VaultFs } from "./adapters/local_vault";
import {
  SecretAdapterError,
  type CommandRunner,
  type SecretsConfig,
  type SecretsPort,
} from "./port";

export interface AdapterDeps {
  runner?: CommandRunner;
  env?: Record<string, string | undefined>;
  fs?: VaultFs;
  platform?: string;
}

/** Instantiate the configured `SecretsPort` adapter without touching secret values. */
export function createAdapter(config: SecretsConfig, deps?: AdapterDeps): SecretsPort {
  switch (config.provider) {
    case "keychain":
      return new KeychainAdapter(config, { runner: deps?.runner, platform: deps?.platform });
    case "doppler":
      return new DopplerAdapter(config, { runner: deps?.runner });
    case "local_vault":
      return new LocalVaultAdapter(config, { runner: deps?.runner, env: deps?.env, fs: deps?.fs });
    case "github_env":
      return new GithubEnvAdapter(config, { env: deps?.env });
    default:
      throw new SecretAdapterError(
        "CONFIG_ERROR",
        "config",
        `unsupported secrets provider '${String(config.provider)}'`,
      );
  }
}
