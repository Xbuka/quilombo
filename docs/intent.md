---
type: Intent
id: QUI-INT-001
title: "Global Intent — Boiuna (Xbuka) Engineering Platform"
description: "Owner-owned direction for the Boiuna ecosystem: ADLC and ACP objectives, 3-plane CQRS governance, target indio doctrine, non-negotiable invariants, and quilombo's platform role."
repo: quilombo
pause: false
rag_index: true
tags: [boiuna, xbuka, intent, adlc, acp, cqrs, platform]
related:
  - docs/vision/VISION.md
  - docs/vision/LORE.md
created: 2026-12-28
updated: 2026-12-28
---

# Global Intent — Boiuna (`Xbuka`)

> This document belongs to the owner. Every repo, workflow, and automation in the `Xbuka`
> organization (**display name: Boiuna**) aligns with this direction. When a spec, task, or
> request contradicts this intent, stop and escalate to the owner instead of guessing.

## 1. Purpose

Build a portable engineering platform — not just an AI harness — that unites Software
Engineering, Support, DevOps, Platform Engineering, AI Engineering, and local inference
research (`llm-homelab`) to **maximize verified changes per dollar without sacrificing
quality**.

- **ADLC (*Agentic Development Lifecycle*):** the end-to-end engineering lifecycle
  (`intent -> spec -> code -> tests/verify -> CI/CD -> infra/deploy -> observability -> learning/autoresearch`).
- **ACP (*Agent Control Plane*):** the control plane governing execution, policy, state,
  retries, async escalation, graduated autonomy, and telemetry across agents.

## 2. Success Metrics (Measured Independently)

1. **Defect recurrence rate** drops and stays below the calibrated project threshold.
2. **Verified changes per dollar (`verified_changes / USD`)** rises against a real,
   measured baseline.

Capacity milestones (`alpha`, `beta`) build the instruments; starting at `v0.1`, changes
to process, harness, models, or engines must prove measurable improvement without
regressing either metric.

## 3. Governance — 3-Plane CQRS

To support parallel execution across local Mac runners, **Claude Duet** (cloud),
**Copilot Coding Agent**, and GitHub Actions without merge conflicts:

- **Plane 1 — Contracts (Git, READ-ONLY during execution, canonical home: `lago`):**
  `Intent`, `Vision`, `Lore`, and `ADR` live as OKF Markdown; `Milestones`, `Specs`,
  `Tasks`, `ACs`, `glossary.yaml` (BDD / Ubiquitous Language), and `.harness/` live as
  pure YAML validated by JSON Schema. Protected by `CODEOWNERS` and Rulesets. Code repos
  declare `brain.repo: Xbuka/lago` (`ref: main`). Read (`indio` CLI, optional thin MCP
  adapter for shell-less clients) and deterministic Write stay strictly separated.
  No agent commits live execution state (`running`) into contract files.
- **Plane 2 — Live Execution / Lease (GitHub):** Issues, Labels, Projects, and atomic
  Actions `concurrency` locks (`state:claimed`, `owner:<agent>`, `branch`, `run_id`,
  `lease_expires_at`). Enables safe multi-agent parallel claiming and expiration.
- **Plane 3 — Evidence & Telemetry (Append-Only):** `run_record/1` (keyed by UUID), OTLP
  JSONL traces, the **GitHub PR Artifacts tab** (`Intent`, `Verification`, `Review`,
  `Fixes and decisions` pinned to SHA), and DuckDB/Parquet evolving to a pluggable DB
  behind a Storage Port.

## 4. Target `indio` Doctrine

Everything that can be deterministic must be deterministic. In the target vision:

- **No agent reads raw documentation file paths directly.**
- **`indio` runs in CI post-merge on `main`** to regenerate and publish deterministic views.
- **`indio` reads only from `main`** behind a Port/Adapter interface, allowing the backing
  source to migrate cleanly in the future with zero consumer changes.

## 5. `lago` & `quilombo` Platform Split

- **`lago` (*Lago das Verdades* — Platform Brain):** single Plane 1 source of truth for
  `Intent`, `Vision`, `Lore`, `ADRs`, BDD `glossary.yaml`, canonical JSON Schemas,
  `REVIEW.md`, `policies/bands.yaml`, and cross-repo ADLC contracts.
- **`quilombo` (Platform Infra):** OpenTofu Org-as-Code for `Xbuka`, reusable GitHub
  Actions workflows (`mise` + `bun`), deploy pipelines, PR Artifact/Release scripts,
  Secrets Port/Adapter (`secrets run`), and OTel Collector templates.

## 6. Non-Negotiable Invariants

1. **Bronze is strictly READ-ONLY.** Raw sessions, traces, and external corpora are never mutated.
2. **Zero secrets or infrastructure leakage (every repo, public or private):** no keys, tokens,
   passwords, real IPs, hostnames, ports, or local home paths in git or CI logs
   (`localhost` / `127.0.0.1` ports are allowed). Revoke leaked secrets first.
3. **Fail-closed verification:** invalid config, schema drift, `0 tests run`, tampered
   receipts, or stale tree hashes exit non-zero.
4. **No direct pushes to `main` (PR-only + SHA-pinned PR Artifacts):** every change
   arrives via Pull Request through CI and Rulesets, never by direct commit or push to
   `main`. The PR description is a concise **purpose-tailored cover sheet** (baseline in
   `Xbuka/.github`, overridden per repo stack/purpose and suggested by `bootstrap` for
   consulting repos). Every PR carries **Option A PR Artifacts**: `Contract` (PR-level,
   rendered deterministically from YAML Intent/Spec/Task/ACs/`verify_layers`), **`Proof`
   (MANDATORY, pinned to HEAD SHA — detailed audit and verification trail)**, `Review`
   (HEAD SHA), `Decisions` (HEAD SHA), and optional `Bench A-B` (`embedded_html`, when
   labeled `bench` or `perf`). Every milestone produces a checksummed **GitHub Release**
   post-merge on `main` with an annotated SemVer tag, deterministic bundle archive,
   `SHA256SUMS`, and `RELEASE_NOTES.md`.
5. **Security rules are fixed (non-configurable):** taint, secrets, supply chain, and
   `unsafe`/eval gates cannot be disabled per project.
6. **Kill switch:** setting `pause: true` in this frontmatter halts routine automation and
   merges until reset by the owner.
7. **English-only git & GitHub artifacts:** code, docs, commits, PR bodies, reviews, and
   artifacts are written in English.
8. **No vendor lock-in:** Student Pack services (Datadog, Doppler, Sentry, MongoDB Atlas)
   always sit behind open standards and Ports & Adapters.
9. **AST anchors only — zero line numbers in ADLC artifacts:** `Milestones`, `Specs`,
   `Tasks`, `ACs`, and `Reviews` forbid `file:line` / `#L123` references and anchor
   exclusively by `{ path, symbol, kind, ast_hash }`, enforced fail-closed by JSON Schema
   and `chapeleira` (`capi`/`indio`). Agents fetch minimal AST slices via `viny` instead
   of reading whole files blindly to save tokens.
