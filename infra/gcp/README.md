# Google Cloud resources for the EC-2 test (`ADR-010`, `QUI-S-012`)

OpenTofu (Terraform-compatible) for what the Cloud Run test needs: APIs, a deploy and a
runtime service account, keyless GitHub Actions access for `main` of this repository, one
project role and a budget alert. The Cloud Run service itself comes with 22b (issue #23).

> **Owner-only:** `tofu plan` and `tofu apply` use your Google Cloud credentials.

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
