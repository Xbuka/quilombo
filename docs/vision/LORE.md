---
type: Lore
id: QUI-LOR-001
title: "Naming Lore — Boiuna (A Arma Escarlate)"
description: "Canonical mapping between Renata Ventura's A Arma Escarlate universe and every repository and internal app in the Xbuka (Boiuna) organization."
repo: quilombo
rag_index: true
tags: [boiuna, lore, naming, arma-escarlate]
related:
  - docs/intent.md
  - docs/vision/VISION.md
created: 2026-12-28
updated: 2026-12-28
---

# Naming Lore — Boiuna (*A Arma Escarlate*)

The ecosystem is named after the Brazilian fantasy trilogy ***A Arma Escarlate*** by
Renata Ventura — a story about learning by failing, fighting forced uniformity and slop,
and turning raw power into responsibility.

## Naming Rules

- **Organization:** `Xbuka` (display name: **Boiuna**) — *Colégio Boiuna*, the floating
  magic school navigating the Amazon river under Pajé Morubixaba.
- **Multi-app or core repositories** take the book, institution, or core pillar name.
- **Internal apps** take characters, objects, or themes whose personality mirrors the
  app's exact technical responsibility.
- **Technical identifiers:** lowercase, ASCII only (no accents, no spaces — e.g. `indio`).

## Repository Map (7 Repos)

| Repo | Lore Origin | Technical Role |
| --- | --- | --- |
| **`lago`** | *Lago das Verdades* — where truth cannot be hidden or corrupted | Platform Brain: canonical Intent, Vision, Lore, BDD `glossary.yaml`, ADRs, schemas, `REVIEW.md`, `bands.yaml`, and cross-repo ADLC contracts (`brain.repo: Xbuka/lago`) |
| **`quilombo`** | The *Quilombo* — the autonomous, free base that gave life and strength to the revolution | Platform Infra: OpenTofu Org-as-Code, reusable CI/CD, Secrets Port/Adapter, Deploy, PR Artifacts & Release tooling |
| **`escarlate`** | Book 1: *A Arma Escarlate* — learning to act, failing, and growing through structure | Agent Control Plane (ACP) and minimal agent runtime (Elixir/OTP) |
| **`chapeleira`** | Book 2: *A Comissão Chapeleira* — resisting imposed uniformity and mediocrity (slop) | Deterministic engineering floor, distributed guardrails, AST intel, verify, `indio` (Rust + TS) |
| **`tempo`** | Book 3: *O Dono do Tempo* — "time is relentless" and "words have power" | Data pipeline (Medallion), verifiers, measured Judge, SLMs/`Laya`/RAG (sole Python repo) |
| **`capoeira`** | *Capoeira* integrated into Brazilian magic — agility, rhythm, and combat energy | Local inference engine (Rust + Metal/CUDA, OpenAI-compatible HTTP/SSE) |
| **`paje`** | *Pajé Morubixaba*, headmaster of Colégio Boiuna — oracle and criterion of truth | Neutral benchmark arena & autoresearch (`paired_bench`, A/A calibration, `min_gain`; Bun/TS + `mise`) |

## Internal Apps by Repository

### `escarlate` (Book 1)
- **`hugo`** *(ex-`cavaco`)* — Hugo Escarlate (Idá), the impulsive young apprentice who
  starts simple and learns through experience. Maps to the **minimal, open-closed agent
  core**: model loop, providers, sessions, tool registry, extension/mods bus, RPC/CLI.
  **Note:** `hugo` itself contains *no* native self-learning or autoresearch loop.
- **`grio`** *(ex-`workshop`)* — Griô, the wise storyteller and guide who sees the whole
  picture. Maps to the **OTP Agent Control Plane (ACP)**: ADLC pipeline, event log,
  sandbox, retries, async escalation, and autonomy policy over `hugo`.

### `chapeleira` (Book 2 — the four Pixies)
- **`capi`** — Ítalo "Capi", strong moral compass and pacifist guardian. Maps to
  **distributed guardrails** (agent native configs, git hooks, fixed security floor,
  configurable diff ratchet).
- **`viny`** — Vinícius "Viny", rebellious questioner pushing for better paths. Maps to
  **intel & hints** (AST/symbol queries, blast radius, deterministic design-pattern hints).
- **`caimana`** — Caimana, adaptive and flowing across environments. Maps to
  **cross-stack verification** (`verify` orchestration, real `run_record/1`, counterfactual
  comparison, `blake3` receipts).
- **`indio`** — Virgílio "Índio", studious keeper of knowledge (ASCII path: `indio`). Maps
  to the **deterministic docs/specs CLI** (post-merge CI updates; reads only from `main`).

### `tempo` (Book 3)
- **`mefisto`** — Mefisto Brofonte, the corrupter. Maps to **Medallion ETL** — the layer
  whose job is precisely to *prevent* data corruption from Bronze RO through Silver to Gold.
- **`saci`** — Saci Peteca, mystical guardian in the Amazon where "cries are muffled". Maps
  to **verifiers, evals, and Judge calibration** — making sure silent failures are caught.
- **`palavras`** — *"Palavras têm poder"* (words have power). Maps to **applied
  intelligence** (Decision Ladder: SLMs, `Laya`, local classifiers, grounded RAG, OKF memory).

## Background Terms (Not Repo Names)
- **Os Anjos / Comissão Chapeleira / Conselho:** legacy slop, rigid conformity, and status
  quo that the platform guards against.
- **Favela Santa Marta:** raw, unprocessed source data (Bronze layer).
- **Korkovado:** historical name considered during design; Platform Infra settled as `quilombo` and Platform Brain settled as `lago` (*Lago das Verdades*).
