/**
 * GitHub Actions Environment Secret adapter.
 *
 * Reads secrets already injected into the runner environment by GitHub Actions.
 */
import { SecretAdapterError, type SecretsConfig, type SecretsPort } from "../port";

export interface GithubEnvAdapterDeps {
  env?: Record<string, string | undefined>;
}

export class GithubEnvAdapter implements SecretsPort {
  readonly provider = "github_env" as const;
  private readonly env: Record<string, string | undefined>;

  constructor(_config: SecretsConfig, deps?: GithubEnvAdapterDeps) {
    this.env = deps?.env ?? process.env;
  }

  resolve(ref: string): string {
    const value = this.env[ref];
    if (value === undefined || value.length === 0) {
      throw new SecretAdapterError(
        "NOT_FOUND",
        this.provider,
        `environment secret not found for ref '${ref}'`,
        ref,
      );
    }
    return value;
  }
}
