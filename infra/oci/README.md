# Agent data backup storage (`ADR-011`, `ADR-012`, `QUI-S-015`)

OpenTofu for the OCI side of the encrypted off-host backup, in two stacks:

| Stack | Holds | Applied by |
| --- | --- | --- |
| `infra/oci` | the `raw` and `records` buckets | the owner first, then CI on merge to `main` |
| `infra/oci/access` | users, groups, policies and the GitHub trust | the owner, by hand |

IAM stays with the owner because whoever writes OCI policies can grant themselves
anything in their scope. The flow is the one of `infra/gcp` (`reusable-tofu.yml`):
validate on pull requests (no plan for OCI, see Access), plan after the merge, and apply only after the owner approves what it would change. Nothing runs until the
`enabled` input of `tofu-oci.yml` is `true`, which it is.

## Access

| Identity | Credential | Can do, on the two backup buckets only |
| --- | --- | --- |
| `boiuna-backup-mac` | API key on the Mac | create objects |
| `boiuna-backup-ci-apply` | API key, secret of environment `oci` (`main`) | read and update bucket settings |
| `boiuna-backup-ci-records` | API key, secret of environment `agent-backup` (`main`) | list and read the records bucket only |

CI uses API keys and not the GitHub token exchange: a tenancy takes one trust per
token issuer, and another project already holds the one for GitHub. These are
long-lived cloud keys in GitHub, which `ADR-011` wanted to avoid (`LAG-ADR-013`).

**No plan on pull requests for this stack.** Credentials are used only by jobs that run
from `main`, so pull requests validate. After the merge the run plans on `main`. If the plan
would create, change, import, move, replace or delete anything, it shows the addresses and
the plan in the run summary and waits in the `destroy-approval` environment. Approve it from the run page
("Review deployments"), on the web or the phone. A plan with no change needs nothing.
An approval holds only for what was shown: the apply stops if the values differ or if
`main` already has a newer version of the stack.

The wait is a step of the workflow, not a wall: a merged change to the workflow or to
`scripts/tofu_changes.sh` can remove it, so read those in the pull request.

**What `apply` could do if a bad change were merged and approved:** make a bucket public, move it to
another compartment it has rights on, or change its settings. It has no permission to
create or delete a bucket, or to read, write or delete objects.

**Unused leftovers of the token exchange:** the three `boiuna-backup-{apply,plan,records}`
service users, the `boiuna-github-actions` application and the repository secrets
`OCI_CI_CLIENT` and `OCI_IDENTITY_DOMAIN_URL`. Removing them is a later, owner-applied
change.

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
# The identity domain requires one unique e-mail per user; aliases of the owner work.
export TF_VAR_mac_user_email='<owner>+boiuna-backup-mac@<domain>'
export TF_VAR_ci_user_emails='{apply="<owner>+boiuna-backup-ci-apply@<domain>",records="<owner>+boiuna-backup-ci-records@<domain>"}'

# 1. Identities and policies, then the buckets.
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

# 4. Secrets of the stack inputs, in the environment `oci`. The stack also needs the three
#    TOFU_STATE_* secrets there.
printf %s "$TF_VAR_tenancy_ocid" | gh secret set OCI_TENANCY_OCID -R $R --env oci
printf %s "$TF_VAR_compartment_ocid" | gh secret set OCI_COMPARTMENT_OCID -R $R --env oci
printf %s "$TF_VAR_namespace" | gh secret set OCI_NAMESPACE -R $R --env oci

# 5. One API key per CI identity (apply -> environment oci, records -> agent-backup):
#    generate with openssl in a private temporary directory, upload the public half
#    with `oci iam user api-key upload`, keep a copy in the Keychain
#    (service boiuna.xbuka.oci.backup-<job>), set the environment secrets OCI_API_KEY,
#    OCI_API_USER_OCID and OCI_API_FINGERPRINT from stdin, and delete the files.

# 6. Apply on merge is on in tofu-oci.yml (`enabled`).
oci session terminate --profile boiuna
```

Read both plans before applying. To rotate a key, upload a new one, replace the two
secrets and the Keychain copy, then delete the old one from the user.

## What differs from `infra/gcp`, and why

Google Cloud accepts the GitHub token with no stored secret. OCI signs with a stored
API key (see Access), so the plan runs only on `main` and every change waits for approval.

## Later

- Mac (phase 3): create an API key pair, add the public key to `boiuna-backup-mac`,
  keep the private key in the Keychain.
- CI (phase 4): the medallion job runs in environment `agent-backup` and reuses
  `ci_login.sh` with that environment's key.
