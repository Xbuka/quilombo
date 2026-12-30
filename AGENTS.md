# quilombo — Agent Entrypoint (< 1 page)

- **Brain:** `Xbuka/lago` (`ref: main`) — read `AGENTS.md`, `STATUS.md`, `REVIEW.md`, `docs/glossary.yaml` (matched terms only), and `docs/adr/ADR-004-alpha-snapshot-and-beta-backlog.md`.
- **Role:** Platform Infra — OpenTofu Org-as-Code (`infra/github/`), reusable GitHub Actions workflows, PR Artifacts (`Option A`), `milestone_release.ts` / `auto_release.ts`, and `status.ts`.

## Commands
- After cloning, run `mise install` before the first commit: it installs the secret-scan Git hook.
- Tests: `bun test` (expect all pass)
- Validate all 7 repos: `bun scripts/validate_adlc.ts --brain ../lago . ../chapeleira ../escarlate ../tempo ../capoeira ../paje`
- Status dashboard: `bun scripts/status.ts --brain ../lago . ../chapeleira ../escarlate ../tempo ../capoeira ../paje --github`
- Workflow lint: `actionlint .github/workflows/*.yml`
- Secret scan: `gitleaks detect --no-git --source . --config .gitleaks.toml --no-banner --redact`

## Conventions & Guardrails
- PR-only into `main` with Option A PR Artifacts (`Contract` + mandatory HEAD-pinned `Proof`, `Review`, `Decisions`).
- Global milestones (`beta..v1.0`) live in `Xbuka/lago/docs/milestones/` — do not duplicate them here.
- `validate_adlc.ts` enforces fail-closed: `status: done` milestones require every referenced spec at `delivery: verified`.
- **2-mistake rule:** add a line here only after an agent repeats the same mistake twice.

## Things Agents Get Wrong
- Never run `tofu apply` from an agent turn without explicit owner approval and `TOFU_GITHUB_TOKEN`.
- On `DELETE /pulls/{n}/artifacts/{identifier}`, pass the **artifact name**, not numeric ID.
- Never approve a pull request, merge one by hand or bypass a ruleset, even though your credential allows it (`LAG-ADR-021`).
- Once the author app is configured in `reusable-agent-pr.yml`, push a `claude/**` or `agent/**` branch and let `agent-pr` open the pull request (title and body from its first commit; a `PR: draft` line keeps it a draft).
