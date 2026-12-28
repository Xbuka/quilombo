/**
 * CLI entrypoint for Boiuna `secrets run` Port/Adapter.
 *
 *   bun scripts/secrets_run.ts --config <path> [--check] -- <cmd> [args...]
 */
import { loadSecretsConfig } from "./secrets/config";
import { createAdapter } from "./secrets/registry";
import { runWithSecrets } from "./secrets/run";

export interface CliArgs {
  configPath: string | null;
  checkOnly: boolean;
  command: string[];
}

export function parseCliArgs(argv: string[]): CliArgs {
  const sep = argv.indexOf("--");
  const flagPart = sep >= 0 ? argv.slice(0, sep) : argv;
  const command = sep >= 0 ? argv.slice(sep + 1) : [];
  let configPath: string | null = null;
  let checkOnly = false;
  for (let i = 0; i < flagPart.length; i++) {
    const arg = flagPart[i];
    if (arg === "--config" && flagPart[i + 1]) {
      configPath = flagPart[i + 1];
      i += 1;
    } else if (arg === "--check") {
      checkOnly = true;
    } else {
      throw new Error(`unknown argument '${arg}'`);
    }
  }
  return { configPath, checkOnly, command };
}

export async function main(argv: string[]): Promise<number> {
  let parsed: CliArgs;
  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    console.error(`secrets_run: ${(err as Error).message}`);
    console.error("usage: secrets_run.ts --config <path> [--check] -- <cmd> [args...]");
    return 2;
  }
  if (!parsed.configPath) {
    console.error("usage: secrets_run.ts --config <path> [--check] -- <cmd> [args...]");
    return 2;
  }
  try {
    const config = loadSecretsConfig(parsed.configPath);
    if (parsed.checkOnly) {
      console.log(`OK secrets_config/1 (${config.provider}, ${config.bindings.length} bindings)`);
      return 0;
    }
    const adapter = createAdapter(config);
    const result = await runWithSecrets({ config, adapter, command: parsed.command });
    if (result.error) {
      console.error(`secrets_run: ${result.error}`);
    }
    return result.exitCode;
  } catch (err) {
    console.error(`secrets_run: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(`secrets_run: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    },
  );
}
