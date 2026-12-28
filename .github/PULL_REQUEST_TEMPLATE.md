## Intent & Spec Traceability
- **Milestone / Spec / Task:** `<QUI-M-ALPHA>` / `<QUI-S-004>` / `<QUI-T-004-01>` (Issue/Link)
- **Why:** <1–2 sentences on the problem solved and system/business impact>

## Execution & Routing Summary
- **Agent / Model:** <e.g., Claude / Copilot / Antigravity / grio + capoeira-local>
- **Cost / Run Record:** <`record_id`, `cache_mode`, USD or `N/A — deterministic/local`>
- **Scope:** <Affected packages, services, or AST/diff boundary — no line numbers>
- **Key Decisions:** <Non-obvious choices made during implementation>

## Risk & Review Focus (Where to Look)
- **Blast Radius:** <Low / Medium / High — affected downstream consumers or data>
- **Security & Auth Impact:** <New endpoints, permission checks, secrets/PII, Bronze RO>
- **Uncertainties / Trade-offs:** <Areas where the agent made assumptions or hit ambiguity>

## Verification & Gates

### Core (Required)
- [ ] Unit / Integration tests passed (`<command>`)
- [ ] Spec ACs & ADLC contracts verified (`validate_adlc` / `caimana`)
- [ ] Lint, types, anti-slop ratchet & security (`gitleaks`) passed
- [ ] Docs / Release notes / PR Artifacts updated (or marked `N/A`)

### Extended Layers (Required only when declared in Spec `verify_layers` — else `N/A`)
| Layer | Status | Command / Proof Artifact |
| --- | --- | --- |
| Contract / Schema | `PASS` / `N/A` | |
| Property / Fuzz (`proptest` / `Hypothesis` / `PropEr`) | `PASS` / `N/A` | |
| Performance / Bench A-B (`paje` / `hyperfine`) | `PASS` / `N/A` | |
| Mutation (`cargo-mutants` / `mutmut`) | `PASS` / `N/A` | |
| Security / Sandbox (denial probes, taint, supply chain) | `PASS` / `N/A` | |
| Visual / UX (screenshots, video, trace, a11y) | `PASS` / `N/A` | |
| E2E / Smoke / Acceptance | `PASS` / `N/A` | |
| Formal Verification (`Kani` / `Verus` / `CrossHair` / `Dialyzer`) | `PASS` / `N/A` | |
