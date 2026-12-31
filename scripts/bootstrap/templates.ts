import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type Mode = "greenfield" | "legacy";
export type SotMode = "repo" | "external" | "linkage";

export interface BootstrapOptions {
  name: string;
  prefix: string;
  mode: Mode;
  sot?: SotMode;
  tracker?: string;
  improves: string;
  degrades: string;
  mitigation: string;
  quilomboRef: string;
  date: string;
}

const QUILOMBO_ROOT = dirname(dirname(dirname(import.meta.path)));
/** Tag of the shared secret check that new repos pin (docs/secrets.md). */
const SECRETS_REF = "secrets-v1";

const LEFTHOOK_YML = `# Secret check shared by all repos: https://github.com/Xbuka/quilombo/blob/main/docs/secrets.md
assert_lefthook_installed: true

remotes:
  - git_url: https://github.com/Xbuka/quilombo
    ref: ${SECRETS_REF}

# Declared here, not in the remote, so a missing download blocks instead of passing.
pre-commit:
  scripts:
    "secret-scan.sh":
      runner: sh

secret-scan:
  scripts:
    "secret-scan.sh":
      runner: sh
`;

const q = (value: string): string => JSON.stringify(value);

function contracts(o: BootstrapOptions): Record<string, string> {
  const spec = `${o.prefix}-S-001`;
  const task = `${o.prefix}-T-001-01`;
  const milestone = `${o.prefix}-M-ALPHA`;
  const greenfield = o.mode === "greenfield";
  const anchor = greenfield
    ? "  - path: src/server.ts\n    symbol: createHandler\n    kind: function\n"
    : "  - path: docs/legacy_sot.yaml\n    symbol: legacy_sot\n    kind: config_key\n";
  const title = greenfield ? "Serve health and version endpoints with traces" : "Record where the legacy source of truth lives";
  const check = greenfield ? "mise run test" : "mise run validate-adlc";

  return {
    "docs/adlc_project.yaml": `schema_version: adlc_project/1\nrepo: ${o.name}\nid_prefix: ${o.prefix}\n`,
    "docs/milestones/alpha.yaml": `schema_version: milestone/1
id: ${milestone}
version: alpha
kind: capacity
repo: ${o.name}
scope: repo
title: ${q(`${o.name} foundation`)}
objective: ${q(title)}
depends_on: []
in_scope:
  - ${q(title)}
out_of_scope:
  - Production rollout
exit_criteria:
  - id: EC-1
    statement: ${q(title)}
    metric: failing_checks
    threshold: "== 0"
    proof: CI run
nfr_tradeoffs:
  improves:
    - ${q(o.improves)}
  degrades:
    - ${q(o.degrades)}
  mitigation: ${q(o.mitigation)}
specs:
  - ${spec}
status: active
updated: ${q(o.date)}
`,
    [`docs/specs/${spec}.yaml`]: `schema_version: spec/1
id: ${spec}
repo: ${o.name}
milestone: ${milestone}
title: ${q(title)}
why: ${q("First verifiable slice of the project.")}
delivery: draft
risk_class: low
owner_only: false
depends_on: []
in_scope:
  - ${q(title)}
out_of_scope:
  - Production rollout
anchors:
${anchor}verify_layers:
  - unit
acs:
  - id: AC-1
    layer: unit
    statement: ${q(title)}
    oracle: exit code 0
    recipe: ${check}
    threshold: "0 failures"
tasks:
  - ${task}
updated: ${q(o.date)}
`,
    [`docs/tasks/${task}.yaml`]: `schema_version: task/1
id: ${task}
spec: ${spec}
milestone: ${milestone}
repo: ${o.name}
title: ${q(title)}
objective: ${q(title)}
executor_hint: claude
acs:
  - AC-1
anchors:
${anchor}touch:
  - ${greenfield ? "src/server.ts" : "docs/legacy_sot.yaml"}
tests_frozen: []
verify_commands:
  - ${check}
done_when: The check exits 0.
max_diff_lines: 200
updated: ${q(o.date)}
`,
  };
}

const SERVER_TS = `export interface Config {
  version: string;
  revision: string;
  otlpEndpoint?: string;
  /** Accept and remember OTLP traces in memory, for smoke tests with no external collector. */
  otlpSink?: boolean;
  send?: typeof fetch;
}

const hex = (bytes: number): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");

async function exportSpan(config: Config, traceId: string, path: string, status: number, startMs: number): Promise<void> {
  const nanos = (ms: number): string => String(BigInt(ms) * 1_000_000n);
  const body = {
    resourceSpans: [{
      resource: { attributes: [{ key: "service.name", value: { stringValue: "SERVICE_NAME" } }] },
      scopeSpans: [{ spans: [{
        traceId, spanId: hex(8), name: path, kind: 2,
        startTimeUnixNano: nanos(startMs), endTimeUnixNano: nanos(Date.now()),
        attributes: [{ key: "http.response.status_code", value: { intValue: status } }],
      }] }],
    }],
  };
  try {
    await (config.send ?? fetch)(\`\${config.otlpEndpoint}/v1/traces\`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(2000),
    });
  } catch {
    console.error("trace export failed");
  }
}

export function createHandler(config: Config): (request: Request) => Promise<Response> {
  const received: string[] = [];
  return async (request) => {
    const started = Date.now();
    const { pathname } = new URL(request.url);
    // The sink answers before any tracing, so exporting to itself cannot recurse.
    if (config.otlpSink && pathname.startsWith("/v1/traces")) {
      if (request.method === "POST") {
        const body = (await request.json()) as { resourceSpans?: { scopeSpans?: { spans?: { traceId?: string }[] }[] }[] };
        for (const resource of body.resourceSpans ?? []) {
          for (const scope of resource.scopeSpans ?? []) {
            for (const span of scope.spans ?? []) if (span.traceId) received.push(span.traceId);
          }
        }
        received.splice(0, received.length - 100);
        return Response.json({});
      }
      const found = received.includes(pathname.slice("/v1/traces/".length));
      return Response.json({ received: found }, { status: found ? 200 : 404 });
    }
    const body =
      pathname === "/healthz" || pathname === "/health" ? { status: "ok" }
      : pathname === "/version" ? { version: config.version, revision: config.revision }
      : null;
    const status = body ? 200 : 404;
    const traceId = hex(16);
    if (config.otlpEndpoint) await exportSpan(config, traceId, pathname, status, started);
    return Response.json(body ?? { error: "not found" }, { status, headers: { "x-trace-id": traceId } });
  };
}

if (import.meta.main) {
  const handler = createHandler({
    version: process.env.APP_VERSION ?? "0.0.0",
    revision: process.env.APP_REVISION ?? "unknown",
    otlpEndpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
    otlpSink: process.env.OTLP_SINK === "1",
  });
  const server = Bun.serve({ port: Number(process.env.PORT ?? 8080), fetch: handler });
  console.log(\`listening on \${server.port}\`);
}
`;

const SERVER_TEST_TS = `import { expect, test } from "bun:test";
import { createHandler } from "./server";

const call = (path: string, config = {}) =>
  createHandler({ version: "1.0.0", revision: "abc", ...config })(new Request(\`http://localhost\${path}\`));

test("serves health and version", async () => {
  expect((await call("/healthz")).status).toBe(200);
  expect(await (await call("/version")).json()).toEqual({ version: "1.0.0", revision: "abc" });
  expect((await call("/nope")).status).toBe(404);
});

test("the sink remembers only the spans posted to it", async () => {
  const handler = createHandler({ version: "1.0.0", revision: "abc", otlpSink: true });
  const body = JSON.stringify({ resourceSpans: [{ scopeSpans: [{ spans: [{ traceId: "abc123" }] }] }] });
  await handler(new Request("http://localhost/v1/traces", { method: "POST", body }));
  expect((await handler(new Request("http://localhost/v1/traces/abc123"))).status).toBe(200);
  expect((await handler(new Request("http://localhost/v1/traces/other"))).status).toBe(404);
  expect((await call("/v1/traces/abc123")).status).toBe(404);
});

test("exports one span carrying the response trace id", async () => {
  const sent: string[] = [];
  const send = async (_url: unknown, init?: RequestInit) => {
    sent.push(String(init?.body));
    return new Response();
  };
  const response = await call("/healthz", { otlpEndpoint: "http://localhost", send });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain(response.headers.get("x-trace-id")!);
});
`;

function legacySot(o: BootstrapOptions): string {
  const rule = {
    repo: "This repository is the source of truth. The legacy tracker is read-only history.",
    external: "The external tracker stays the source of truth. Contracts here reference its ticket ids.",
    linkage: "Neither side is replaced. Commit SHAs and ticket ids link the two.",
  }[o.sot!];
  return `legacy_sot:\n  mode: ${o.sot}\n  tracker: ${q(o.tracker ?? "none")}\n  rule: ${q(rule)}\n`;
}

export function renderSkeleton(o: BootstrapOptions): Record<string, string> {
  const greenfield = o.mode === "greenfield";
  const tasks = greenfield ? '[tasks.test]\nrun = "bun test"\n\n' : "";
  const files: Record<string, string> = {
    ...contracts(o),
    "AGENTS.md": `# ${o.name} — Agent Entrypoint

## Reading order
1. \`docs/milestones/alpha.yaml\`
2. \`docs/specs/\` and \`docs/tasks/\`
${o.mode === "legacy" ? "3. `docs/legacy_sot.yaml`\n" : ""}
## Commands
${greenfield ? "- Tests: `mise run test`\n" : ""}- Contracts: \`mise run validate-adlc\` (needs a \`quilombo\` checkout next to this repo)
- Setup after clone: \`mise install\` (also installs the secret-scan Git hook)
- Secret scan: \`mise run secret-scan\`

## Conventions
- PR-only into \`main\`.
- No secrets, local home paths or line-number anchors in Git.
`,
    "mise.toml": `[tools]
bun = "1.5.0"
gitleaks = "8.28.0"
lefthook = "2.3.3"

# \`mise install\` after cloning also installs the Git hooks.
[hooks]
postinstall = "lefthook install"

${tasks}[tasks.validate-adlc]
run = "bun ../quilombo/scripts/validate_adlc.ts ."

[tasks.secret-scan]
run = "lefthook run secret-scan"
`,
    ".gitignore": ".storage/\nnode_modules/\n.env\n.env.*\n.DS_Store\n",
    ".gitleaks.toml": readFileSync(join(QUILOMBO_ROOT, ".gitleaks.toml"), "utf8"),
    "lefthook.yml": LEFTHOOK_YML,
  };
  if (greenfield) {
    files["src/server.ts"] = SERVER_TS.replace("SERVICE_NAME", o.name);
    files["src/server.test.ts"] = SERVER_TEST_TS;
    files["Dockerfile"] = `FROM oven/bun:1.5.0-slim
WORKDIR /app
COPY src ./src
USER bun
ARG APP_VERSION=0.0.0
ARG APP_REVISION=unknown
ENV PORT=8080 APP_VERSION=$APP_VERSION APP_REVISION=$APP_REVISION
EXPOSE 8080
CMD ["bun", "src/server.ts"]
`;
    files[".github/workflows/ci.yml"] = `name: CI

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  ci:
    uses: Xbuka/quilombo/.github/workflows/reusable-bun.yml@${o.quilomboRef}
    with:
      quilombo_ref: ${o.quilomboRef}
`;
  } else {
    files["docs/legacy_sot.yaml"] = legacySot(o);
  }
  return files;
}
