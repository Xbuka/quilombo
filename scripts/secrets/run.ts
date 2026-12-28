/**
 * Core `secrets run` executor.
 *
 * Resolves all bindings strictly in memory before spawning the child process,
 * clears adapter caches immediately after building the child environment, and
 * streams stdout/stderr through independent `StreamRedactor` instances.
 */
import { validateSecretsConfig } from "./config";
import { SecretAdapterError, type SecretsConfig, type SecretsPort } from "./port";
import { StreamRedactor, redactError } from "./redact";

export interface SpawnedProcess {
  stdout: ReadableStream<Uint8Array>;
  stderr: ReadableStream<Uint8Array>;
  exited: Promise<number>;
}

export type ProcessSpawner = (
  cmd: string[],
  env: Record<string, string | undefined>,
) => SpawnedProcess;

export interface RunWithSecretsOptions {
  config: SecretsConfig;
  adapter: SecretsPort;
  command: string[];
  baseEnv?: Record<string, string | undefined>;
  spawner?: ProcessSpawner;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
  schemaPath?: string;
}

export interface RunWithSecretsResult {
  exitCode: number;
  spawned: boolean;
  error?: string;
}

const defaultSpawner: ProcessSpawner = (cmd, env) => {
  const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe", env });
  return {
    stdout: proc.stdout,
    stderr: proc.stderr,
    exited: proc.exited,
  };
};

async function pipeRedacted(
  stream: ReadableStream<Uint8Array>,
  redactor: StreamRedactor,
  sink: (chunk: string) => void,
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      const redacted = redactor.push(text);
      if (redacted.length > 0) sink(redacted);
    }
    const tail = redactor.push(decoder.decode()) + redactor.flush();
    if (tail.length > 0) sink(tail);
  } finally {
    reader.releaseLock();
  }
}

/** Resolve bindings, spawn child with injected env, and redact stdout/stderr. */
export async function runWithSecrets(options: RunWithSecretsOptions): Promise<RunWithSecretsResult> {
  const validated = validateSecretsConfig(options.config, options.schemaPath);
  if (options.command.length === 0) {
    return { exitCode: 2, spawned: false, error: "missing command to execute after --" };
  }

  const resolvedMap: Record<string, string> = {};
  const secretValues: string[] = [];

  try {
    for (const binding of validated.bindings) {
      const isRequired = binding.required !== false;
      try {
        const value = await options.adapter.resolve(binding.ref);
        resolvedMap[binding.env] = value;
        secretValues.push(value);
      } catch (err) {
        if (err instanceof SecretAdapterError && err.code === "NOT_FOUND" && !isRequired) {
          continue;
        }
        throw err;
      }
    }
  } catch (err) {
    return {
      exitCode: 1,
      spawned: false,
      error: redactError(err, secretValues),
    };
  } finally {
    options.adapter.clear?.();
  }

  const childEnv: Record<string, string | undefined> = {
    ...(options.baseEnv ?? process.env),
    ...resolvedMap,
  };
  const onStdout = options.onStdout ?? ((chunk) => process.stdout.write(chunk));
  const onStderr = options.onStderr ?? ((chunk) => process.stderr.write(chunk));
  const spawner = options.spawner ?? defaultSpawner;

  const stdoutRedactor = new StreamRedactor(secretValues);
  const stderrRedactor = new StreamRedactor(secretValues);

  let child: SpawnedProcess;
  try {
    child = spawner(options.command, childEnv);
  } catch (err) {
    return { exitCode: 127, spawned: false, error: redactError(err, secretValues) };
  }

  await Promise.all([
    pipeRedacted(child.stdout, stdoutRedactor, onStdout),
    pipeRedacted(child.stderr, stderrRedactor, onStderr),
  ]);
  const exitCode = await child.exited;
  return { exitCode, spawned: true };
}
