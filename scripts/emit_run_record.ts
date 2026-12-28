/**
 * Deterministic CI `run_record/1` receipt emitter.
 *
 * Emits sanitized receipts validated fail-closed against `schemas/run_record.schema.json`.
 * Rejects local home paths, Bronze markers, and secret patterns before writing.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { findSensitiveMarkers } from "./evidence_guard";

export const DEFAULT_RUN_RECORD_SCHEMA_PATH = join(
  import.meta.dir,
  "../schemas/run_record.schema.json",
);

export type RunWorkflow = "local" | "ci" | "mac";

export interface EmitRunRecordInput {
  repo: string;
  sha: string;
  workflow?: RunWorkflow;
  attempt?: number;
  agent?: string;
  provider?: string;
  model?: string;
  command: string;
  exitCode: number;
  startedAt?: string | null;
  finishedAt?: string | null;
  usd?: number;
  latencyS?: number;
  artifacts?: Array<{ path: string; sha256: string }>;
  schemaPath?: string;
}

export interface RunRecord {
  schema_version: "run_record/1";
  record_id: string;
  repo: string;
  sha: string;
  workflow: RunWorkflow;
  attempt: number;
  agent: string;
  provider: string;
  model: string;
  started_at: string | null;
  finished_at: string | null;
  cost: {
    tokens_in: number;
    tokens_out: number;
    usd: number;
    latency_s: number;
  };
  acceptance: {
    command: string;
    exit_code: number;
    sha256: string;
  };
  verdict: "pass" | "fail" | "error";
  artifacts: Array<{ path: string; sha256: string }>;
  parent_record_id: null;
}

function sha256Hex(text: string): string {
  return new Bun.CryptoHasher("sha256").update(text).digest("hex");
}

function assertCleanField(field: string, value: string): void {
  const hits = findSensitiveMarkers(value);
  if (hits.length > 0) {
    throw new Error(`refused sensitive content in '${field}': ${hits.map((h) => h.detail).join("; ")}`);
  }
}

/** Reject sensitive markers in arbitrary text by throwing fail-closed. */
export function sanitizeText(text: string): string {
  assertCleanField("text", text);
  return text.trim();
}

function isIsoDateTime(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value);
}

/** Validate a candidate `run_record/1` object against `schemas/run_record.schema.json`. */
export function validateRunRecord(
  record: unknown,
  schemaPath = DEFAULT_RUN_RECORD_SCHEMA_PATH,
): string[] {
  const errors: string[] = [];
  const schema = JSON.parse(readFileSync(schemaPath, "utf8")) as {
    required?: string[];
    properties?: Record<string, { const?: string; enum?: string[]; pattern?: string }>;
  };
  if (typeof record !== "object" || record === null || Array.isArray(record)) {
    return ["record must be an object"];
  }
  const obj = record as Record<string, unknown>;
  const allowedRoot = new Set(Object.keys(schema.properties ?? {}));
  for (const key of Object.keys(obj)) {
    if (!allowedRoot.has(key)) errors.push(`unexpected property '${key}'`);
  }
  for (const req of schema.required ?? []) {
    if (!(req in obj)) errors.push(`missing required property '${req}'`);
  }
  if (obj.schema_version !== "run_record/1") errors.push("schema_version must be 'run_record/1'");
  const recIdPattern = new RegExp(schema.properties?.record_id?.pattern ?? "^run-[0-9a-f]{7,40}-[0-9]+$");
  if (typeof obj.record_id !== "string" || !recIdPattern.test(obj.record_id)) {
    errors.push("invalid record_id");
  }
  const shaPattern = new RegExp(schema.properties?.sha?.pattern ?? "^[0-9a-f]{7,40}$");
  if (typeof obj.sha !== "string" || !shaPattern.test(obj.sha)) errors.push("invalid sha");
  for (const f of ["repo", "agent", "provider", "model"] as const) {
    if (typeof obj[f] !== "string" || (obj[f] as string).length === 0) {
      errors.push(`${f} must be a non-empty string`);
    }
  }
  const allowedWorkflows = schema.properties?.workflow?.enum ?? ["local", "ci", "mac"];
  if (typeof obj.workflow !== "string" || !allowedWorkflows.includes(obj.workflow)) {
    errors.push("invalid workflow");
  }
  if (typeof obj.attempt !== "number" || !Number.isInteger(obj.attempt) || obj.attempt < 1) {
    errors.push("attempt must be an integer >= 1");
  }
  for (const ts of ["started_at", "finished_at"] as const) {
    const val = obj[ts];
    if (val !== null && (typeof val !== "string" || !isIsoDateTime(val))) {
      errors.push(`${ts} must be an ISO date-time string or null`);
    }
  }
  const cost = obj.cost as Record<string, unknown> | undefined;
  if (!cost || typeof cost !== "object") {
    errors.push("cost must be an object");
  } else {
    if (!Number.isInteger(cost.tokens_in) || (cost.tokens_in as number) < 0) errors.push("invalid cost.tokens_in");
    if (!Number.isInteger(cost.tokens_out) || (cost.tokens_out as number) < 0) errors.push("invalid cost.tokens_out");
    if (typeof cost.usd !== "number" || cost.usd < 0) errors.push("invalid cost.usd");
    if (cost.latency_s !== undefined && (typeof cost.latency_s !== "number" || cost.latency_s < 0)) {
      errors.push("invalid cost.latency_s");
    }
  }
  const acc = obj.acceptance as Record<string, unknown> | undefined;
  if (!acc || typeof acc !== "object") {
    errors.push("acceptance must be an object");
  } else {
    if (typeof acc.command !== "string" || acc.command.length === 0) errors.push("invalid acceptance.command");
    if (!Number.isInteger(acc.exit_code)) errors.push("invalid acceptance.exit_code");
    if (typeof acc.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(acc.sha256)) {
      errors.push("invalid acceptance.sha256");
    }
  }
  const allowedVerdicts = schema.properties?.verdict?.enum ?? ["pass", "fail", "error"];
  if (typeof obj.verdict !== "string" || !allowedVerdicts.includes(obj.verdict)) {
    errors.push("invalid verdict");
  }
  if (!Array.isArray(obj.artifacts)) {
    errors.push("artifacts must be an array");
  } else {
    for (const [idx, art] of obj.artifacts.entries()) {
      const a = art as Record<string, unknown>;
      if (!a || typeof a.path !== "string" || a.path.length === 0) errors.push(`artifacts[${idx}].path invalid`);
      if (!a || typeof a.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(a.sha256)) {
        errors.push(`artifacts[${idx}].sha256 invalid`);
      }
    }
  }
  return errors;
}

/** Build and validate a sanitized `run_record/1` receipt fail-closed. */
export function emitRunRecord(input: EmitRunRecordInput): RunRecord {
  const repo = sanitizeText(input.repo);
  const sha = input.sha.trim().toLowerCase();
  const command = sanitizeText(input.command);
  const agent = sanitizeText(input.agent ?? "github-actions");
  const provider = sanitizeText(input.provider ?? "none");
  const model = sanitizeText(input.model ?? "none");
  const attempt = input.attempt ?? 1;
  const workflow: RunWorkflow = input.workflow ?? "ci";
  const artifacts = (input.artifacts ?? []).map((a) => ({
    path: sanitizeText(a.path),
    sha256: a.sha256,
  }));
  const record: RunRecord = {
    schema_version: "run_record/1",
    record_id: `run-${sha.slice(0, 12)}-${attempt}`,
    repo,
    sha,
    workflow,
    attempt,
    agent,
    provider,
    model,
    started_at: input.startedAt ?? null,
    finished_at: input.finishedAt ?? null,
    cost: {
      tokens_in: 0,
      tokens_out: 0,
      usd: Math.max(0, input.usd ?? 0),
      latency_s: Math.max(0, input.latencyS ?? 0),
    },
    acceptance: {
      command,
      exit_code: Math.trunc(input.exitCode),
      sha256: sha256Hex(`${command}\n${Math.trunc(input.exitCode)}\n${sha}`),
    },
    verdict: input.exitCode === 0 ? "pass" : "fail",
    artifacts,
    parent_record_id: null,
  };
  const issues = validateRunRecord(record, input.schemaPath);
  if (issues.length > 0) {
    throw new Error(`invalid run_record/1: ${issues.join("; ")}`);
  }
  return record;
}

function getFlag(argv: string[], key: string): string | undefined {
  const idx = argv.indexOf(key);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

function main(argv: string[]): number {
  const repo = getFlag(argv, "--repo");
  const sha = getFlag(argv, "--sha");
  const command = getFlag(argv, "--command");
  const exitCodeRaw = getFlag(argv, "--exit-code");
  const outPath = getFlag(argv, "--out");
  if (!repo || !sha || !command || exitCodeRaw === undefined || !outPath) {
    console.error(
      "usage: emit_run_record.ts --repo <name> --sha <hex> --command <cmd> --exit-code <int> --out <path> [--workflow ci|local|mac] [--started-at iso] [--finished-at iso] [--attempt n] [--agent s] [--provider s] [--model s] [--usd n] [--latency-s n]",
    );
    return 2;
  }
  const exitCode = Number(exitCodeRaw);
  const record = emitRunRecord({
    repo,
    sha,
    command,
    exitCode,
    workflow: (getFlag(argv, "--workflow") as RunWorkflow | undefined) ?? "ci",
    attempt: Number(getFlag(argv, "--attempt") ?? "1"),
    agent: getFlag(argv, "--agent"),
    provider: getFlag(argv, "--provider"),
    model: getFlag(argv, "--model"),
    startedAt: getFlag(argv, "--started-at") || null,
    finishedAt: getFlag(argv, "--finished-at") || null,
    usd: Number(getFlag(argv, "--usd") ?? "0"),
    latencyS: Number(getFlag(argv, "--latency-s") ?? "0"),
  });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  console.log(`OK emit-run-record: ${record.record_id} (${record.verdict}) -> ${outPath}`);
  return 0;
}

if (import.meta.main) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (err) {
    console.error(`emit_run_record: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
