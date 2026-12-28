# GitHub Org-as-Code (`Xbuka` / Boiuna)

Declarative OpenTofu configuration managing all six Boiuna repositories, `main` branch
rulesets, and Plane 2 lease/executor labels.

> **Owner-only boundary:** `tofu apply` requires org admin credentials and explicit owner
> approval. Never commit `.tfstate`, tokens, or `.tfvars` with secrets.

## Prerequisites

1. Install OpenTofu (`mise install opentofu` or package manager).
2. Export `GITHUB_TOKEN` (fine-grained org token with Administration, Contents, Issues, and
   Metadata read/write scoped to `Xbuka`) via your secrets adapter (`secrets run`).

## Workflow

```bash
cd infra/github
tofu init
tofu fmt -check
tofu validate

# Import the three repositories that already exist in Xbuka before the first apply:
tofu import 'github_repository.boiuna["chapeleira"]' chapeleira
tofu import 'github_repository.boiuna["escarlate"]' escarlate
tofu import 'github_repository.boiuna["tempo"]' tempo

# Always review plan before applying:
tofu plan
# Owner-only:
tofu apply
```

## Notes

- `prevent_destroy = true` protects every repository from accidental deletion.
- Public repos retain free GitHub-hosted Actions minutes and rulesets on the Free plan.
- Org-level self-hosted runner groups and GitHub App identity are added in `v0.2` / `v0.3`.
