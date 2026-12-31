import type { DeployAdapter } from "./port";

export interface Release {
  image: string;
  digest: string;
  version: string;
}

export interface Smoke {
  status: number;
  passed: boolean;
  traceId: string;
}

export interface Collector {
  endpoint: string;
  /** Extra environment the service needs to reach this collector. */
  env?: Record<string, string>;
  /** `url` and `headers` are those of the release under test. */
  received(traceId: string, url: string, headers: Record<string, string>): boolean | Promise<boolean>;
  stop(): void;
}

/** Minimal OTLP/HTTP trace sink, so the receipt cites a span that really arrived. */
export function startCollector(hostname = process.platform === "linux" ? "0.0.0.0" : "127.0.0.1"): Collector {
  const seen = new Set<string>();
  const server = Bun.serve({
    hostname,
    port: 0,
    async fetch(request) {
      const body = (await request.json()) as { resourceSpans?: { scopeSpans?: { spans?: { traceId?: string }[] }[] }[] };
      for (const resource of body.resourceSpans ?? []) {
        for (const scope of resource.scopeSpans ?? []) {
          for (const span of scope.spans ?? []) if (span.traceId) seen.add(span.traceId);
        }
      }
      return Response.json({});
    },
  });
  return {
    endpoint: `http://host.docker.internal:${server.port}`,
    received: (traceId) => seen.has(traceId),
    stop: () => void server.stop(true),
  };
}

/**
 * The service is its own OTLP sink, for a provider where the caller cannot be reached (Cloud Run).
 * It proves the service exported the span over OTLP/HTTP, not delivery to an external collector.
 */
export function selfCollector(): Collector {
  return {
    endpoint: "http://127.0.0.1:8080",
    env: { OTLP_SINK: "1" },
    async received(traceId, url, headers) {
      if (!traceId) return false;
      return (await fetch(`${url}/v1/traces/${traceId}`, { headers, signal: AbortSignal.timeout(3000) })).ok;
    },
    stop: () => {},
  };
}

/** Passes only when the service is healthy, reports the expected version and its span arrived. */
export async function smoke(
  url: string,
  version: string,
  collector: Collector,
  attempts = 40,
  delayMs = 250,
  headers: Record<string, string> = {},
): Promise<Smoke> {
  let last: Smoke = { status: 503, passed: false, traceId: "" };
  // What the last attempt saw, logged when the smoke fails. No URL or header goes into it.
  let seen = "no response";
  // Cloud Run reserves some paths ending in "z": if the platform, not the service, answers /healthz, use /health.
  let healthPath = "/healthz";
  for (let i = 0; i < attempts; i += 1) {
    try {
      const health = await fetch(`${url}${healthPath}`, { headers, signal: AbortSignal.timeout(3000) });
      const traceId = health.headers.get("x-trace-id") ?? "";
      const answer = await fetch(`${url}/version`, { headers, signal: AbortSignal.timeout(3000) });
      seen = `${healthPath} ${health.status}${traceId ? "" : " without a trace id"}, /version ${answer.status}`;
      if (!traceId && healthPath === "/healthz" && health.status === 404 && answer.headers.get("x-trace-id")) {
        healthPath = "/health";
        console.error(`smoke: ${seen}; trying /health`);
        i -= 1; // The switch does not use up an attempt.
        continue;
      }
      const info = (await answer.json()) as { version?: string };
      last = { status: health.status, traceId, passed: health.ok && info.version === version && (await collector.received(traceId, url, headers)) };
      if (last.passed) return last;
    } catch (error) {
      // Not listening yet, or not the service answering.
      seen = `${seen} (${error instanceof Error ? error.name : "error"})`.slice(0, 200);
    }
    await Bun.sleep(delayMs);
  }
  console.error(`smoke failed for version ${version}: ${seen}`);
  return last;
}

export interface Rehearsal {
  smoke: Smoke;
  onboardingMinutes: number;
  rollbackRehearsed: boolean;
  swapTestPassed: boolean;
}

/** previous -> current -> rollback to previous -> current, then the same image on the other adapter. */
export async function rehearse(options: {
  service: string;
  primary: DeployAdapter;
  swap: DeployAdapter;
  previous: Release;
  current: Release;
  collector: Collector;
  startedAt: number;
  attempts?: number;
}): Promise<Rehearsal> {
  const { service, primary, swap, previous, current, collector, attempts } = options;
  const env = { OTEL_EXPORTER_OTLP_ENDPOINT: collector.endpoint, ...collector.env };
  const release = async (adapter: DeployAdapter, target: Release): Promise<Smoke> => {
    const { url, headers } = await adapter.deploy({ service, image: target.image, env });
    return smoke(url, target.version, collector, attempts, undefined, headers);
  };
  if (previous.digest === current.digest) throw new Error("rehearse: previous and current images must differ");
  try {
    const first = await release(primary, previous);
    const onboardingMinutes = Number(((Date.now() - options.startedAt) / 60_000).toFixed(3));
    const upgraded = await release(primary, current);
    const restored = await release(primary, previous);
    const final = await release(primary, current);
    await primary.down(service);
    const swapped = await release(swap, current);
    return {
      smoke: { ...final, passed: first.passed && upgraded.passed && final.passed },
      onboardingMinutes,
      rollbackRehearsed: first.passed && upgraded.passed && restored.passed,
      swapTestPassed: swapped.passed,
    };
  } finally {
    await primary.down(service);
    await swap.down(service);
  }
}
