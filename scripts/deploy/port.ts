/** Deploy Port (ADR-009 decision 1, ADR-010). Provider-specific code lives only in adapters. */
export interface DeployRequest {
  service: string;
  /** Image reference the adapter can run: a local image ID or `registry/name@sha256:...`. */
  image: string;
  env: Record<string, string>;
}

export interface DeployAdapter {
  readonly name: string;
  /** Replaces whatever is running for this service and returns its base URL. */
  deploy(request: DeployRequest): Promise<{ url: string; headers?: Record<string, string> }>;
  down(service: string): Promise<void>;
}

export type Runner = (cmd: string[], env?: Record<string, string>) => string;

export const run: Runner = (cmd, env) => {
  const result = Bun.spawnSync(cmd, { env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) {
    throw new Error(`${cmd.slice(0, 3).join(" ")} failed: ${result.stderr.toString().trim().slice(-800)}`);
  }
  return result.stdout.toString().trim();
};

/** `docker port` / `compose port` print `host:port`, one line per address family. */
export function loopbackUrl(published: string): string {
  const port = published.split("\n")[0]?.match(/:(\d+)$/)?.[1];
  if (!port) throw new Error(`no published port in '${published}'`);
  return `http://127.0.0.1:${port}`;
}
