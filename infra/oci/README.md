# Agent data backup storage (`ADR-011`, `ADR-012`, `QUI-S-015`)

OpenTofu for the OCI side of the encrypted off-host backup, in two stacks:

| Stack | Holds | Applied by |
| --- | --- | --- |
| `infra/oci` | the `raw` and `records` buckets | the owner first, then CI on merge to `main` |
| `infra/oci/access` | users, groups, policies and the GitHub trust | the owner, by hand |

IAM stays with the owner because whoever writes OCI policies can grant themselves
anything in their scope. The flow is the one of `infra/gcp` (`reusable-tofu.yml`):
plan on pull requests, apply on merge, deletions refused. Nothing runs until the
variable `TOFU_OCI_ENABLED` is `true`.

## Access

| Identity | Obtained by | Can do, on the two backup buckets only |
| --- | --- | --- |
| `boiuna-backup-mac` | API key on the Mac | create objects |
| `boiuna-backup-plan` | job on a pull request | read bucket settings |
| `boiuna-backup-apply` | job in environment `oci` (`main`) | update buckets |
| `boiuna-backup-records` | job in environment `agent-backup` (`main`) | list and read the records bucket only |

**What `apply` could do if a bad change were merged:** make a bucket public, move it to
another compartment it has rights on, or change its settings. It has no permission to
create or delete a bucket, or to read, write or delete objects.

**What `plan` exposes:** a pull request from a branch of this repository can edit the
workflow and use the plan identity, the OAuth client secret and the state credentials.
Forks get none of them. The state key pair covers all of `boiuna-tfstate`, which is
already true of the other stacks.

- `PutObject` on a new name needs only `OBJECT_CREATE`; replacing an object needs
  `OBJECT_OVERWRITE`, which is not granted. Uploads should still send
  `if-none-match: *`. Multipart needs `OBJECT_OVERWRITE`, so the Mac sends one
  `PutObject` per object (limit 50 GiB).
- Policies only add up: these limits hold only while no other policy or group gives
  these users more.
- Apply refuses a retention rule (no `RETENTION_RULE_MANAGE`): grant it first if one
  is ever wanted.

## Storage tier

The tenancy is Always Free only: 20 GB shared by Standard, Infrequent Access and
Archive, the OpenTofu state included. `raw` is therefore `Standard`: Archive would add
no room, and would bring a restore of up to one hour and a 90-day minimum retention.
The tier cannot be changed later. Nothing is deleted by age.

## One-time setup (owner, all from the CLI)

Run in a local shell with `oci`, `tofu` and `gh`. Values stay in variables and pipes:
never in chat or Git. State credentials are exported as in `../github/README.md`.

```bash
R=Xbuka/quilombo
oci session authenticate --region sa-saopaulo-1 --profile-name boiuna
export OCI_CLI_PROFILE=boiuna OCI_CLI_AUTH=security_token
export TF_VAR_auth=SecurityToken TF_VAR_config_file_profile=boiuna

export TF_VAR_tenancy_ocid="$(awk -F= '/^\[boiuna\]/{p=1;next} /^\[/{p=0} p&&$1=="tenancy"{print $2}' ~/.oci/config)"
export TF_VAR_compartment_ocid="$(oci iam compartment list -c "$TF_VAR_tenancy_ocid" --name boiuna --query 'data[0].id' --raw-output)"
export TF_VAR_identity_domain_url="$(oci iam domain list -c "$TF_VAR_tenancy_ocid" --display-name Default --query 'data[0].url' --raw-output)"
export TF_VAR_namespace="$(oci os ns get --query data --raw-output)"
export TF_VAR_github_repository_subject="$(gh api repos/$R --jq '"repo:\(.owner.login)@\(.owner.id)/\(.name)@\(.id)"')"

# 1. Identities, application and trust, then the buckets.
(cd infra/oci/access && tofu init && tofu plan -out=tfplan && tofu apply tfplan)
(cd infra/oci && tofu init && tofu plan -out=tfplan && tofu apply tfplan)

# 2. Lock the providers. Commit both lock files; CI fails without them.
for d in infra/oci infra/oci/access; do
  (cd $d && tofu providers lock -platform=linux_amd64 -platform=darwin_arm64)
done

# 3. Environments limited to main. Before step 5: GitHub creates a missing one unprotected.
for e in oci agent-backup; do
  gh api -X PUT repos/$R/environments/$e -F 'deployment_branch_policy[protected_branches]=false' -F 'deployment_branch_policy[custom_branch_policies]=true'
  gh api -X POST repos/$R/environments/$e/deployment-branch-policies -f name=main -f type=branch
done

# 4. Secrets. Repository level, because the pull request plan needs them.
printf %s "$TF_VAR_tenancy_ocid" | gh secret set OCI_TENANCY_OCID -R $R
printf %s "$TF_VAR_compartment_ocid" | gh secret set OCI_COMPARTMENT_OCID -R $R
printf %s "$TF_VAR_namespace" | gh secret set OCI_NAMESPACE -R $R
printf %s "$TF_VAR_identity_domain_url" | gh secret set OCI_IDENTITY_DOMAIN_URL -R $R
(cd infra/oci/access && tofu output -raw ci_oauth_client) | gh secret set OCI_CI_CLIENT -R $R

# 5. Turn plan and apply on.
gh variable set TOFU_OCI_ENABLED -R $R -b true
oci session terminate --profile boiuna
```

Read both plans before applying. A Free identity domain allows two custom
applications; this stack uses one. The GitHub `sub` format was not exercised: if the
first login is refused, compare the trust rules with the claim of a real token.

## Where the client secret is kept

In the state of `access/` (`boiuna-tfstate`, key `oci-agent-backup-access/`), in clear
text, and in old versions of that object. The bucket is private and versioned. It is
not private from this repository's jobs: the state key pair, a repository secret,
reads the whole bucket. The pull request plan is given the client secret anyway, and
the secret alone opens no data, because the exchange also needs a GitHub token whose
`sub` matches a trust rule. To rotate it, regenerate it in the application, apply
`access/` again and repeat the last secret command.

## What differs from `infra/gcp`, and why

Only authentication. Google Cloud accepts the GitHub token with no stored secret; the
OCI token exchange also requires an OAuth client secret (`OCI_CI_CLIENT`), and
`ci_login.sh` does the exchange because no pinned action is used for it.

The GitHub `sub` format for these jobs was not exercised. Repositories created after
2026-07-15 use `repo:<owner>@<id>/<repo>@<id>:...`; if the first login is refused,
compare with the claim of a real token.

## Later

- Mac (phase 3): create an API key pair, add the public key to `boiuna-backup-mac`,
  keep the private key in the Keychain.
- CI (phase 4): the medallion job runs in `agent-backup` and reuses `ci_login.sh`.
