# Google Cloud resources for the EC-2 test (`ADR-010`, `QUI-S-012`)

OpenTofu (Terraform-compatible) for what the Cloud Run test needs: APIs, a deploy and a
runtime service account, keyless GitHub Actions access for `main` of this repository, one
project role and a budget alert. The Cloud Run service itself comes with 22b (issue #23).

> CI plans on pull requests and applies on merge (below). The first apply is by hand.

Not managed here: the project, billing, and anything in it that is not part of this test.
To change provider, replace this folder and follow `ADR-010`.

## State

Stored in the existing `boiuna-tfstate` bucket (OCI) under `gcp-ec2-test/`, so it is
private, versioned, locked and does not depend on the provider it describes. It contains
the billing account ID. Credentials are the ones described in `../github/README.md`.

## First run (adopts existing resources)

```bash
cd infra/gcp
gcloud auth application-default login
export AWS_ACCESS_KEY_ID="$(security find-generic-password -s boiuna.xbuka.oci.tfstate -a access_key_id -w)"
export AWS_SECRET_ACCESS_KEY="$(security find-generic-password -s boiuna.xbuka.oci.tfstate -a secret_access_key -w)"
export AWS_ENDPOINT_URL_S3="$(security find-generic-password -s boiuna.xbuka.oci.tfstate -a s3_endpoint -w)"
cp terraform.tfvars.example terraform.tfvars   # then fill it in
tofu init
tofu plan -out=tfplan
```

Apply only if the plan ends with `0 to add` and `0 to destroy`. Read every `change`: the
code was written from a description of the resources, so a difference usually means the
code is wrong, not the cloud. Fix the code and plan again.

```bash
tofu apply tfplan
```

After that, delete `imports.tf` in a follow-up pull request.

## Read what exists

```bash
P=<project-id>; B=<billing-account-id>
DEPLOY="ec2-test-deploy@$P.iam.gserviceaccount.com"
gcloud services list --enabled --project "$P"
gcloud iam service-accounts get-iam-policy "$DEPLOY" --project "$P"
gcloud iam service-accounts get-iam-policy "ec2-test-run@$P.iam.gserviceaccount.com" --project "$P"
gcloud iam workload-identity-pools providers describe quilombo-main \
  --workload-identity-pool github-ec2-test --location global --project "$P"
gcloud projects get-iam-policy "$P" --flatten='bindings[].members' \
  --filter="bindings.members:$DEPLOY" --format='table(bindings.role, bindings.members)'
gcloud billing budgets list --billing-account "$B"
```

## Validate on pull requests, apply on merge

`.github/workflows/tofu-gcp.yml` (flow in `reusable-tofu.yml`, shared with `infra/oci`) uses two keyless accounts, declared in `access/`:
`ec2-test-plan` (read-only; no job of this stack plans with it now) and `ec2-test-apply` (pushes to `main` of this
workflow only). If the plan deletes or replaces anything, the apply waits for the owner in the `destroy-approval` environment.

**CI cannot apply these; run them by hand:** budget changes, the Workload Identity pool
and provider, any project role other than `roles/run.developer`, and `access/` itself.

### One-time setup (owner)

1. Finish the first apply above, so the state holds the existing resources.
2. `cd infra/gcp/access`, export the state credentials, then
   `tofu init && tofu apply -var project_id=<project-id> -var billing_account_id=<billing-account-id>`.
3. In the repository settings, add the secrets `GCP_PROJECT_ID`, `GCP_PROJECT_NUMBER`,
   `GCP_BILLING_ACCOUNT_ID` and `GCP_BUDGET_ID` (the `TOFU_STATE_*` secrets already exist).
4. Create the environment `gcp` and limit its deployment branches to `main`.
5. Set the repository variable `TOFU_GCP_ENABLED` to `true`.

### What this trusts

- `apply` can widen itself up to a ceiling the owner accepted: it can grant or revoke
  `roles/run.developer` for any principal, itself included, anywhere in the shared
  project. It cannot grant other project roles (so not owner), write identity pools,
  change the two CI accounts, or change billing.
- It can enable or disable APIs in the shared project and manage the two test accounts,
  including who may use them. Review changes to `infra/gcp/` as permission changes.
- The state key pair covers the whole bucket, the `github-org` state included, so it is a
  secret of the stack environments only.
- A pull request from a branch of this repository can still edit a workflow and use the
  read-only plan account, which the identity pool gives to any pull request.