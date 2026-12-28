# GitHub Org-as-Code (`Xbuka` / Boiuna)

Declarative OpenTofu configuration managing all eight public Boiuna repositories,
`main` branch rulesets, and Plane 2 lease/executor labels.

> **Owner-only boundary:** `tofu apply` requires org admin credentials and explicit owner
> approval. Never commit `.tfstate`, private keys, tokens, or `.tfvars` with secrets.

## Prerequisites & Auth (`boiuna-tofu` GitHub App)

1. Install OpenTofu (`mise install opentofu@1.9.0`).
2. Authenticate via the org-installed **`boiuna-tofu` GitHub App** (preferred over PATs):
   - Repository variable `TOFU_APP_ID` (`6433069`)
   - Repository secret `TOFU_APP_PRIVATE_KEY` (PEM private key; keep local backup in macOS Keychain / Vault, never on disk or in git)
   - App permissions (installed on `Xbuka`, All repositories):
     - **Administration:** Read and write
     - **Issues:** Read and write
     - **Contents:** Read and write
     - **Metadata:** Read-only
   - `.github/workflows/tofu.yml` mints ephemeral 1-hour tokens via
     `actions/create-github-app-token` (pinned to SHA), falling back to `TOFU_GITHUB_TOKEN`
     only if App credentials are unset.

## Workflow

```bash
cd infra/github
tofu init
tofu fmt -check
tofu validate

# Import all 8 existing Xbuka repositories before the first apply:
tofu import 'github_repository.boiuna[".github"]' .github
tofu import 'github_repository.boiuna["lago"]' lago
tofu import 'github_repository.boiuna["quilombo"]' quilombo
tofu import 'github_repository.boiuna["chapeleira"]' chapeleira
tofu import 'github_repository.boiuna["escarlate"]' escarlate
tofu import 'github_repository.boiuna["tempo"]' tempo
tofu import 'github_repository.boiuna["capoeira"]' capoeira
tofu import 'github_repository.boiuna["paje"]' paje

# Always review plan before applying:
tofu plan
# Owner-only:
tofu apply
```

## Notes

- **Remote state backend:** configure an encrypted remote backend (e.g., Cloudflare R2 free,
  S3, or HCP Terraform free) before relying on automated `tofu apply` inside ephemeral CI
  runners so `terraform.tfstate` persists across runs.
- **Apply guard:** automated CI `tofu apply` on `main` stays gated behind repo variable
  `TOFU_APPLY_ENABLED=true` until a remote backend and the initial 8 imports are in place.
- `prevent_destroy = true` protects every repository from accidental deletion.
- Public repos retain free GitHub-hosted Actions minutes and rulesets on the Free plan.
- Org-level self-hosted runner groups are scheduled for `v0.2` / `v0.3`.
