# GitHub Org-as-Code (`Xbuka` / Boiuna)

Declarative OpenTofu configuration managing all eight public Boiuna repositories,
`main` branch rulesets, the `secrets-v*` tag ruleset, Plane 2 lease/executor labels, fork pull request workflow
approval, who may open pull requests, and secret scanning with push protection.

> **Owner-only boundary:** `tofu apply` requires org admin credentials and explicit owner
> approval. Never commit `.tfstate`, private keys, tokens, or `.tfvars` with secrets.

## Prerequisites & Auth (`boiuna-tofu` GitHub App)

1. Install OpenTofu (`mise install opentofu@1.10.10`).
2. Authenticate via the org-installed **`boiuna-tofu` GitHub App** (preferred over PATs):
   - Repository variable `TOFU_APP_CLIENT_ID` (`Iv23liARARYidX9Suv1a`) — preferred over deprecated `app-id` input (`TOFU_APP_ID` kept as fallback)
   - Secret `TOFU_APP_PRIVATE_KEY` of the environment `github-org` (`main` only) (PEM private key; keep local backup in macOS Keychain / Vault, never on disk or in git)
   - App permissions (installed on `Xbuka`, All repositories):
     - **Administration:** Read and write
     - **Issues:** Read and write
     - **Contents:** Read and write
     - **Metadata:** Read-only
   - `.github/workflows/tofu.yml` mints ephemeral 1-hour tokens via
     `actions/create-github-app-token` (pinned to SHA). There is no personal token fallback:
     without the App credentials the run fails.

## Remote State Backend (OCI Object Storage — Day-0 Bootstrap)

OpenTofu uses the `s3` backend with native S3 lockfiles (`use_lockfile = true`, OpenTofu
`>= 1.10.0`) backed by Oracle Cloud Infrastructure (OCI) Object Storage Always Free tier
in `sa-saopaulo-1`:

- **Bucket:** `boiuna-tfstate` (compartment `boiuna`, `Standard` tier, `NoPublicAccess`,
  Object Versioning `Enabled`).
- **State key:** `github-org/terraform.tfstate`.
- **Chicken-and-egg bootstrap:** `boiuna-tfstate` is intentionally provisioned once as a
  Day-0 bootstrap resource outside this state so the state store cannot destroy itself.
  Future `infra/oci/` stacks in `quilombo` will store their own keys inside `boiuna-tfstate`
  and may optionally import the bucket with `prevent_destroy = true`.
- **Least-privilege IAM:** dedicated OCI service user `boiuna-tofu` in group
  `boiuna-tfstate-rw`, scoped via policy to `read buckets` and `manage objects` **only** on
  `boiuna-tfstate` inside compartment `boiuna`.
- **No secrets or namespace in git:** GitHub Actions reads these secrets of the stack environments (`main` only):
  - `TOFU_STATE_ACCESS_KEY_ID` (OCI Customer Secret Key access key)
  - `TOFU_STATE_SECRET_ACCESS_KEY` (OCI Customer Secret Key secret key)
  - `TOFU_STATE_S3_ENDPOINT` (`https://<namespace>.compat.objectstorage.sa-saopaulo-1.oraclecloud.com`)
- **Local runs (macOS Keychain `boiuna.xbuka.oci.tfstate`):**
  ```bash
  export AWS_ACCESS_KEY_ID="$(security find-generic-password -s boiuna.xbuka.oci.tfstate -a access_key_id -w)"
  export AWS_SECRET_ACCESS_KEY="$(security find-generic-password -s boiuna.xbuka.oci.tfstate -a secret_access_key -w)"
  export AWS_ENDPOINT_URL_S3="$(security find-generic-password -s boiuna.xbuka.oci.tfstate -a s3_endpoint -w)"
  export GITHUB_TOKEN="$(gh auth token)"
  ```

## Settings the GitHub provider does not cover

`contribution.tf` declares two repository settings against the REST API with
`Mastercard/restapi` (pinned to 3.0.1), because `integrations/github` 6.13.0 has no
argument for them: fork pull request workflow approval (`all_external_contributors`) and
pull request creation (`collaborators_only`). Changing either by hand shows up as drift
and the next apply puts it back.

- Every destroy method is `GET`: a `DELETE` on a repository path would delete the repository.
- `repository_read_fields.json` lists the fields of the repository answer that are not
  compared. If GitHub adds a field, the plan shows an update that only re-sends the policy;
  add the field to the list.
- Local runs need `export REST_API_BEARER="$(gh auth token)"` next to `GITHUB_TOKEN`.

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

# Import existing protect-main rulesets (format: <repo>:<ruleset_id>):
#   tofu import 'github_repository_ruleset.main["<repo>"]' '<repo>:<ruleset_id>'

# Import existing Plane 2 labels (format: <repo>:<label>):
#   tofu import 'github_issue_label.plane2["<repo>:<label>"]' '<repo>:<label>'

# Always review plan before applying:
tofu plan
# Owner-only:
tofu apply
```

## Notes

- **CI flow:** `tofu.yml` calls `reusable-tofu.yml`: validate on pull requests, a plan on a
  manual run from `main`, and apply on
  merge to `main` only while the repository variable `TOFU_APPLY_ENABLED` is `true`. A plan
  that deletes or replaces anything waits for the owner's approval in the `destroy-approval`
  environment (Actions run, "Review deployments").
- **Supply-chain hardening:** all external GitHub Actions across `Xbuka/quilombo` are pinned to full commit SHAs (Node 24 runtimes), and org-wide **Immutable Releases** (`enforced_repositories: all`) lock every published SemVer tag and release asset using the draft → upload → publish flow in `scripts/milestone_release.ts`.
- `prevent_destroy = true` protects every repository from accidental deletion.
- Public repos retain free GitHub-hosted Actions minutes and rulesets on the Free plan.
- Org-level self-hosted runner groups are scheduled for `v0.2` / `v0.3`.

## Author app of agent pull requests (`LAG-ADR-021`)

`agent-pr.yml` opens the pull request of a pushed `claude/**` or `agent/**` branch with an app,
so the owner can approve it. Owner-only setup:

1. Create the app `boiuna-author` in `Xbuka`: no webhook; **Contents** and **Pull requests** read
   and write; installed on all repositories. Generate a private key.
2. Apply this stack, which declares the `agent-pr` environment (only `main` may use it).
3. With the 1Password CLI signed in, store the key, which never goes into the OpenTofu state
   or a file on disk:
   `for r in lago quilombo chapeleira escarlate tempo capoeira paje .github; do op document get "boiuna.xbuka.github.author-app xbuka" --vault BOIUNA | gh secret set AUTHOR_APP_PRIVATE_KEY --repo "Xbuka/$r" --env agent-pr; done`

A caller of `reusable-agent-pr.yml` needs `secrets: inherit`: without it the job gets an empty key.
