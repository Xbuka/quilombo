/**
 * Central output and error redaction for `secrets run`.
 *
 * `StreamRedactor` retains a sliding tail of `maxSecretLen - 1` characters so
 * a secret split across arbitrary chunk boundaries can never leak.
 */

export const REDACTED = "[REDACTED]";

function normalizeSecrets(secrets: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const s of secrets) {
    if (s.length > 0) unique.add(s);
  }
  return Array.from(unique).sort((a, b) => b.length - a.length);
}

/** Replace every occurrence of each known non-empty secret value longest-first. */
export function redactOutput(text: string, secrets: readonly string[]): string {
  const ordered = normalizeSecrets(secrets);
  if (ordered.length === 0 || text.length === 0) return text;
  let out = text;
  for (const secret of ordered) {
    if (out.includes(secret)) {
      out = out.split(secret).join(REDACTED);
    }
  }
  return out;
}

/** Redact an unknown thrown error into a safe string without echoing secret values. */
export function redactError(err: unknown, secrets: readonly string[]): string {
  const raw = err instanceof Error ? err.message : String(err);
  return redactOutput(raw, secrets);
}

/** Stateful streaming redactor safe against secrets split across chunk boundaries. */
export class StreamRedactor {
  private readonly secrets: string[];
  private readonly tailLen: number;
  private buffer = "";

  constructor(secrets: readonly string[]) {
    this.secrets = normalizeSecrets(secrets);
    this.tailLen = this.secrets.length > 0 ? this.secrets[0].length - 1 : 0;
  }

  push(chunk: string): string {
    if (chunk.length === 0) return "";
    if (this.secrets.length === 0) return chunk;
    this.buffer = redactOutput(this.buffer + chunk, this.secrets);
    if (this.tailLen === 0) {
      const out = this.buffer;
      this.buffer = "";
      return out;
    }
    if (this.buffer.length <= this.tailLen) {
      return "";
    }
    const emitLen = this.buffer.length - this.tailLen;
    const out = this.buffer.slice(0, emitLen);
    this.buffer = this.buffer.slice(emitLen);
    return out;
  }

  flush(): string {
    if (this.buffer.length === 0) return "";
    const out = redactOutput(this.buffer, this.secrets);
    this.buffer = "";
    return out;
  }
}
