---
type: Vision
id: QUI-VIS-001
title: "Ideal Vision — Boiuna (Xbuka) ADLC & ACP Platform"
description: "Complete architectural vision for the 6-repo Boiuna ecosystem: ADLC/ACP boundaries, 3-plane CQRS, distributed anti-slop guardrails, complete test/verify layers, Decision Ladder, Medallion data contract, Student Pack portability, and milestone progression."
repo: quilombo
rag_index: true
tags: [boiuna, xbuka, vision, adlc, acp, anti-slop, verification, medallion, roadmap]
related:
  - docs/intent.md
  - docs/vision/LORE.md
created: 2026-12-28
updated: 2026-12-28
---

# Ideal Vision — Boiuna (`Xbuka`)

> **Carve, do not rewrite from scratch:** reuse proven code already copied from
> `agent-harness` and `llm-homelab`, pruning excess after test validation.
> **Vision (`v1.0`) is separate from activation order (`alpha` -> `v1.0`):** every
> capability has a defined home, while each milestone activates only what has real
> prerequisites and measured data.

## 1. The 7-Repo Constellation (`lago` Brain + `quilombo` Infra + 5 Code Repos)

```mermaid
flowchart TB
    subgraph L["lago (Platform Brain — Lago das Verdades)"]
        L_DOC["OKF Intent / Vision / Lore / ADRs"]
        L_CON["YAML Contracts (Milestones / Specs / Tasks / Schemas)"]
        L_POL["glossary.yaml (BDD) / REVIEW.md / bands.yaml"]
    end

    subgraph K["quilombo (Platform Infra)"]
        K_TF["OpenTofu (Org Xbuka, rulesets, runners)"]
        K_CI["Reusable CI/CD (mise + bun), Releases and Deploy"]
        K_SEC["Secrets Port/Adapter (Doppler / Keychain / Vault)"]
    end

    subgraph C["chapeleira (Deterministic Floor — Rust + TS)"]
        C_CAPI["capi (Distributed guardrails, agent configs, githooks)"]
        C_VINY["viny (AST/symbol intel and design hints)"]
        C_CAIM["caimana (Verify gate, run_record/1, counterfactual)"]
        C_INDI["indio (Deterministic CLI, reads main only)"]
    end

    subgraph E["escarlate (ACP and Agent Runtime — Elixir/OTP)"]
        E_HUGO["hugo (Minimal open-closed agent, no self-learning)"]
        E_GRIO["grio (OTP ACP: ADLC pipeline, retries, escalation)"]
    end

    subgraph T["tempo (Data, Evals and Intelligence — sole Python repo)"]
        T_MEF["mefisto (Medallion DuckDB/Parquet contract)"]
        T_SACI["saci (Verifiers, measured Judge, regressions)"]
        T_PAL["palavras (SLMs, Laya, classifiers, RAG/OKF)"]
    end

    subgraph ENG["capoeira (Local Inference Engine — Rust + Metal/CUDA)"]
        ENG_SRV["Qwen4 OpenAI-compat HTTP/SSE ($0/attempt)"]
    end

    subgraph ARENA["paje (Benchmark Arena and Autoresearch — Bun/TS + mise)"]
        AR_RUN["paired_bench, A/A calibration, min_gain, autoresearch"]
    end

    L_CON --> K
    L_CON --> C
    L_CON --> E
    L_CON --> T
    L_POL -.->|"matched terms + REVIEW.md"| C
    K_CI -.->|"workflows + runners"| C
    K_CI -.->|"workflows + runners"| E
    K_CI -.->|"workflows + runners"| T
    K_CI -.->|"Mac GPU runner"| ENG

    E_GRIO -->|"extensions / dispatch"| E_HUGO
    E_GRIO -->|"CLI/JSON + TRACEPARENT"| C_CAIM
    E_HUGO -->|"HTTP OpenAI-compat"| ENG_SRV
    T_PAL -->|"HTTP OpenAI-compat"| ENG_SRV
    AR_RUN -->|"HTTP OpenAI-compat"| ENG_SRV
    C_CAIM -->|"run_record/1 + OTLP"| T_MEF
    E_GRIO -->|"traces + events"| T_MEF
    AR_RUN -->|"run_record/1 + metrics"| T_MEF
    T_MEF -->|"rule score (fire/false_block)"| C_CAPI
    T_MEF -->|"JIT session context"| C_VINY
    T_MEF -->|"Gold datasets"| T_PAL
    T_PAL -->|"Laya weights / route / tier"| E_GRIO
    T_SACI -->|"agreement / regressions"| E_GRIO
    K_SEC -.->|"runtime injection"| E_GRIO
    K_SEC -.->|"runtime injection"| T_SACI
```

### Stack Boundary (Strict Minimalism)

| Repo | Primary Stack | Why |
| --- | --- | --- |
| `lago` | OKF Markdown, YAML, JSON Schema | Single Platform Brain (`brain.repo: Xbuka/lago`) |
| `quilombo` | OpenTofu (HCL), GitHub Actions, Bun/TS, `mise` | Infra-as-Code, CI/CD, releases, deploy |
| `chapeleira` | Rust (Sans-IO core + CLI) + thin Bun/TS adapters | Fast, fail-closed deterministic floor |
| `escarlate` | Elixir / OTP | Supervision, concurrency, fault-tolerant ACP |
| `tempo` | **Python (`uv`, DuckDB, Parquet)** — *sole Python repo* | Data, ETL, evals, ML/classifiers, RAG |
| `capoeira` | Rust + Metal / CUDA | Maximum local inference throughput and parity |
| `paje` | **Bun/TS + `mise`** — *zero Python* | Fast, portable benchmark and autoresearch runner |

## 2. 3-Plane CQRS & Read/Write Separation

```mermaid
flowchart LR
    subgraph W1["WRITE 1: Contract (Git, rare and audited)"]
        G["OKF .md (Intent/Vision/Lore/ADR) + YAML (Milestones/Specs/Tasks)"]
    end

    subgraph W2["WRITE 2: Live State / Lease (GitHub, concurrent)"]
        GH["Issues + Labels + Actions concurrency lock (claimed, owner, TTL)"]
    end

    subgraph W3["WRITE 3: Evidence (append-only by UUID)"]
        EV["run_record/1 + OTLP + PR Artifacts tab (pinned to SHA) + Parquet"]
    end

    subgraph R["READ Unified (main only)"]
        IND["indio (Port/Adapter) + GitHub Projects Board"]
    end

    W1 -->|"CI post-merge on main"| R
    W2 --> R
    W3 --> R
```

- **ADLC operational files** (`Milestones`, `Specs`, `Tasks`, `ACs`, `.harness/`) use
  **pure YAML validated by JSON Schema** (`additionalProperties: false`) with **strict
  AST anchors `{ path, symbol, kind, ast_hash }`** — zero line numbers (`file:123` /
  `#L123` are rejected fail-closed by schema and CI so merges never corrupt references).
- **AST-driven token economy:** agents query `viny` (`tree-sitter`/SCIP/LSP) for minimal
  AST slices (symbol index, signatures, target symbol body, callers/blast radius) instead
  of reading whole files blindly.
- **No direct raw-doc reads in the target vision:** agents query `indio` (which reads strictly
  from `main` behind a Port/Adapter); CI runs `indio` post-merge on `main` to refresh views.
- **PR descriptions stay concise (review cover sheet) and tailored per repo purpose:**
  `Xbuka/.github` (provisioned by OpenTofu) holds the org-wide default baseline
  `PULL_REQUEST_TEMPLATE.md`; each repo overrides `.github/PULL_REQUEST_TEMPLATE.md` to
  highlight its own stack, invariants, and extended verification layers (proposed by
  `bootstrap` when onboarding new or consulting repos).
- **Detailed audit evidence lives in the GitHub PR Artifacts tab (Option A):**
  1. `Contract` *(PR-level)*: deterministic render of `Intent` + `Spec` + `Task(s)` + ACs +
     `verify_layers` directly from Plane 1 YAML contracts.
  2. `Proof` *(**MANDATORY**, pinned to HEAD SHA)*: full Core + Extended test matrix,
     `run_record/1` metrics, counterfactual outcome, and bundle checksums.
  3. `Review` *(pinned to HEAD SHA)*: rubric review, blast radius, anti-slop, security.
  4. `Decisions` *(pinned to HEAD SHA)*: non-obvious choices, dogfood fixes, and backlog.
  5. `Bench A-B` *(`embedded_html`, optional)*: required when labeled `bench` or `perf`.
  Every change enters `main` exclusively via Pull Request.
- **Per-milestone releases run post-merge on `main`:** each completed milestone produces an
  annotated SemVer tag, a deterministic release artifact bundle (`.tar.gz`), `SHA256SUMS`,
  `RELEASE_NOTES.md`, and a GitHub Release:
  `alpha -> v0.0.1-alpha`, `beta -> v0.0.2-beta`, `v0.1 -> v0.1.0`, `v0.2 -> v0.2.0`,
  `v0.3 -> v0.3.0`, `v0.4 -> v0.4.0`, `v1.0 -> v1.0.0`.

## 3. Core Architectural Principles

1. **`run_record/1` at the center + counterfactual verification:** "100% replay" is impossible.
   Every task captures repo, SHA, acceptance command, real cost (tokens, USD, latency), and
   `parent_record_id`, emitting `IMPROVED / REGRESSED / UNCHANGED` against baseline. Cache is
   an optimization, never a pillar — runs must pass with cache off.
2. **Maximum freedom for frontier agents:** skills express owner preferences and trade-offs,
   never rigid recipes. Do not concentrate all guardrails inside blocking hooks. Pair that
   freedom with **AST-first context economy** (minimum symbols/slices, zero line numbers).
3. **Vertical slices over hexagonal for AI:** keep domain (pure), port (trait/interface), and
   adapter (I/O) cohesive and small so single workers fit them cleanly in context.
4. **Deterministic first, qualitative measured:** `chapeleira` owns all deterministic gates;
   the LLM Judge (`tempo/saci`) evaluates only qualitative dimensions (architecture, clarity,
   cohesion, trade-offs) and must prove agreement on a human gold set before gating anything.
5. **Rust extensibility:** extend via data (schema/template/config) and external CLI/JSON
   processes. No in-process plugins/WASM/NIFs; embedded Lua (`mlua`) enters only if proven pain
   demands conditional config logic.

## 4. Distributed Guardrails & Anti-Slop Model (Ratchet on Diff)

Guardrails live at the lowest natural layer, applied in **ratchet mode on diff** (no
regression allowed, no mandatory legacy rewrite):

1. **Agent native configs & permissions** (Claude, Antigravity, Codex, OpenCode, Pi)
2. **Native compilers, types & linters** (`clippy`, `ruff`, `biome`, `credo`, `dialyzer`, `tsc`)
3. **AST & structural audit (`tree-sitter` Rust evaluator)** + configurable `.harness/<app>/config.yaml`
4. **Git hooks** (fast local feedback)
5. **OS sandbox** (Seatbelt / write-deny for Bronze RO and isolated autoresearch)
6. **CI/CD** (`mise` + `bun` required checks)
7. **Lightweight boundary hooks + 3x circuit breaker** (with actionable hints)

### Three Anti-Slop Rule Families

| Family | Metrics & Rules | Configurable? | Hint / Action |
| --- | --- | --- | --- |
| **1. Coupling & Architecture** *(C&K, Martin)* | `LCOM4 == 1`, Fan-out `Ce <= 7`, Instability `I_origin >= I_dest`, `DIT <= 1`, Demeter `<= 1`, `0` dependency cycles | **Yes** (per stack pack & `.harness/<app>/config.yaml`; e.g., `LCOM4` N/A in Elixir) | Deterministic hint pointing to SRP, DIP, composition, or vertical slice |
| **2. Structural Readability (no comment-slop)** | (a) Identifier entropy (block generic names like `data`/`info`/`result`/`temp`/`obj`/`item`/`res`/`val` in scopes `> 5` lines; min 3 chars except `i,j,k,id,ok,tx,db`); (b) max nesting `<= 3`; (c) effective SLOC/fn `<= 30`; (d) variable live range `<= 15` lines; (e) arity `<= 3` (no positional boolean flags); (f) magic literals `= 0` outside named constants (`0, 1, -1` exempt). **Comment rule:** block inline body comments and echo comments (Jaccard `> 0.45`); allow only `SAFETY:`, `INVARIANT:`, `WORKAROUND: <link>`, and public API docs (`///`, `/**`). | **Yes** (ratchet thresholds calibrated by `mefisto`) | Guard clauses, Extract Method, Parameter Object, Meaningful Names |
| **3. Fixed Security Floor** | Taint analysis (untrusted input -> sink), supply chain allowlist + `cargo-deny`/`osv-scanner`, secret entropy `<= 4.5` bits / `gitleaks`, `unsafe`/`eval`/CORS `= 0` without `// SAFETY:`, Bronze RO | **No** (always enforced) | Input validation, env/vault, explicit safety audit |

**Calibration feedback loop:** `tempo/mefisto` scores every guardrail rule (`fire`,
`false_block`, `cost`). Noisy rules are tuned or pruned based on measured evidence instead
of frustrating frontier agents.

## 5. Complete Test Layers & `verify` Orchestration

`verify` (`chapeleira/caimana`) is **not only E2E**. It is the fail-closed gate that selects
and runs the bounded recipes required for each artifact type and binds a `blake3` receipt to
the final tree hash (`tests_run > 0`):

- **Unit** (isolated pure logic; never test trivial field changes; no vacuous tests)
- **Integration** (module collaboration, traces, assertions)
- **Contract** (JSON Schema, OpenAPI, black-box CLI)
- **Property / Fuzz** (`proptest`, `Hypothesis`, `PropEr`)
- **Mutation** (opt-in: `cargo-mutants`, `mutmut`)
- **Performance** (dedicated `hyperfine` / `decode_bench`, separated from E2E)
- **Security / Sandbox** (FS/net/env denial probes, timeout/orphan checks, taint, secret scan)
- **Visual / UX** (feature map, named screenshots per viewport, video for flows/motion, Playwright trace on failure, a11y, calibrated visual judge)
- **E2E** (full user flow per artifact recipe: `api_contract`, `cli`, `ux`, `judge`, `schema`, `docs`, `trace`, `sandbox`, `ci`, `perf`)
- **Smoke & Acceptance** (post-deploy liveness and release UAT)
- **Formal Verification (horizon):** Rust (`Kani`/`Verus`/`Creusot`), Python (`CrossHair`/`Hypothesis`), TS (type system + Z3), Elixir (`Dialyzer` + `Credo` + `PropEr`).

## 6. Decision Ladder, Medallion & Student Pack Portability

- **Decision Ladder (cheapest sufficient intelligence):**
  `0. Deterministic (chapeleira)` -> `1. Local Classifiers / Laya / SLMs (tempo/palavras)` -> `2. Calibrated Judge (JEV/Cleff, tempo/saci)` -> `3. Frontier LLM (last resort)`.
- **Medallion as data contract (`tempo/mefisto`):** Bronze RO (any repo: `agentsview`, `run_record/1`, OTLP, `paje`) -> Silver (normalized, redacted, exact conservation) -> Gold (DuckDB/Parquet serving cost metrics, rule scores, JIT context, eval/training datasets).
- **Student Pack without lock-in:** Datadog (OTLP exporter), Doppler (`secrets run` adapter), Sentry (error/alert exporter), and MongoDB Atlas (future trigger: ~1M records or multi-writer) always sit behind open standards and Ports & Adapters with local defaults.

## 7. Adopted *AI-Native SDLC Playbook* Practices (Deterministic-First)

Seven high-leverage practices adapted from Anthropic's *AI-Native SDLC Playbook* without
frontier-token bloat:

1. **Declarative `REVIEW.md` (3 passes + nit cap):** `Bugs`, `Security`, and `Compliance
   vs Contract`; `Important` vs `Nit`; **max 5 nits per PR**; `Do not report` generated or
   CI-enforced findings. Shared by Copilot Code Review, frontier reviewers, and `saci`.
2. **Sub-1-page `AGENTS.md` + 2-mistake rule:** four terse blocks (`Commands`,
   `Conventions`, `Architecture`, `Things agents get wrong`). Add a line only after an
   agent repeats the **same mistake twice**.
3. **RED-first bugfixes + `tests_frozen`:** commit a failing reproduction test first,
   lock it in `tests_frozen` (enforced by hook), then fix code without editing the test.
4. **Config regression evals at `$0`:** treat `AGENTS.md`, skills, `REVIEW.md`, and
   `capi` rules as code; regression-test changes on `paje` + local `capoeira` (`$0`) plus
   deterministic `chapeleira` fixtures instead of nightly frontier API calls.
5. **Deterministic Control Bands (`policies/bands.yaml`, Western Electric 1σ/2σ/3σ):**
   detection uses zero LLM (`1σ` log, `2σ` read-only diagnosis, `3σ` gated PR/Intent or
   rehearsed rollback). Every incident becomes a permanent regression eval.
6. **Zero-cost Git/PR Leading & Lagging metrics:** `mefisto` derives Intent survival rate,
   spec rework (commits after first Task), first-pass CI rate, and PR rework cycles
   directly from git/PR history to feed `verified_changes / USD`.
7. **OS Sandbox hardening & Legacy SoT modes (consulting-ready):** `failIfUnavailable`,
   deny `~/.ssh`/`~/.aws/credentials`, strip `GITHUB_TOKEN` from sandboxed subprocesses,
   network `allowedDomains`; and explicit coexistence modes for external enterprises
   (`Repo as SoT`, `Legacy Jira/ServiceNow as SoT`, or `Linkage` via commit SHA/ID).

## 8. Milestone Progression (Summary)

| Milestone | Focus | Exit Gate |
| --- | --- | --- |
| **`alpha`** | Foundation, prune copied repos, `quilombo` OpenTofu + canonical contracts | 0 `.storage/` or local paths in git; CI green; 1 contract source |
| **`beta`** | `chapeleira` honest floor (`capi`, `viny`, `caimana`, `indio`) | Real `run_record/1` + counterfactual tests; daily dogfood in 2 repos |
| **`v0.1`** | `tempo` Medallion (`mefisto`), measured Judge (`saci`), optional Datadog OTLP | >= 20 real runs; rule `false_block` report; gold-set Judge measured |
| **`v0.2`** | `capoeira` local engine ($0), `paje` paired bench/autoresearch, Secrets Port/Adapter | Parity preserved; 1 real A/A + keep/discard run; `secrets run` active |
| **`v0.3`** | `escarlate` ACP (`hugo` + `grio` OTP), 3 real retries, async escalation | 1 full autonomous ADLC cycle ending in human-merged PR with cost |
| **`v0.4`** | `tempo/palavras` (`Laya`/SLMs/RAG/OKF), `bootstrap` (code+infra), first deploy | Measured routing savings; < 15 min stack onboarding; live smoke + OTel |
| **`v1.0`** | Full Boiuna Ideal Vision (dogfood + 1 external consulting-style repo) | Sustained improvement in >= 1 north-star metric; swap-tested borders |
