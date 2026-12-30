# Copilot Code Review Instructions — `quilombo`

Follow the shared policy in `Xbuka/lago/REVIEW.md` (`ref: main`). Humans remain accountable for merge approval; automated findings are advisory.

## Repository Role & Invariants
- **`quilombo`** is Platform Infra: OpenTofu Org-as-Code (`infra/github/`), reusable GitHub Actions workflows, PR Artifact scripts (`Option A`), release scripts, and `validate_adlc.ts` / `status.ts`.
- **GitHub Actions hardening:** pin every external action to a full 40-char commit SHA, keep `permissions:` minimal, and never widen token scopes silently.
- **OpenTofu safety:** never commit state files or secrets; never assume org-level Copilot Business licensing (`Xbuka` is `plan: free` per `LAG-ADR-002`).
- **Option A PR Artifacts:** only 6 canonical tabs (`Contract`, `Proof`, `Review`, `Decisions`, `Bench A-B`, `Questions`); fold Copilot review output into `Review` under `### External Review: GitHub Copilot`.
- **Zero secrets or personal local home paths** in committed files or artifacts.

## Passes (Tag Every Finding)
- **Bugs:** broken script logic, non-idempotent artifact folding, schema validation gaps, missing fail-closed exits.
- **Security:** workflow permission widening, unpinned actions, secret/token leaks, `<script>`/external URL/home-path bypasses in `pr_artifacts.ts`.
- **Compliance:** diff matches `Contract` (Intent, Spec, ACs, AST anchors, `verify_layers`), `lago/REVIEW.md`, and `LAG-ADR-002`.

## Severity & Noise Cap
- Distinguish **Important** (breaks security/CI/validation/Option A rules) vs **Nit** (minor polish).
- Report at most **5 nits** per pull request; summarize extras as a count.
- Do **not** report generated files, lockfiles, `.storage/`, or legacy debt listed in `ADR-004` unless touched by the diff.
