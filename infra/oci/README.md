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

## One-time setup (owner)

State credentials are the ones in `../github/README.md`. Keep every value out of chat
and Git.

1. In the Default identity domain, create a confidential application with only the
   client credentials grant and no app roles. Keep its client ID and secret. A Free
   domain allows two such custom applications.
2. In `access/`, copy `terraform.tfvars.example`, fill it in (the repository IDs come
   from `gh api repos/<owner>/<repo>`), then `tofu init`, `tofu plan -out=tfplan`,
   review and `tofu apply tfplan`, with an administrator profile in `~/.oci/config`.
3. Create the buckets by hand, once: in `infra/oci`, copy `terraform.tfvars.example`,
   fill it in, then `tofu init`, `tofu plan -out=tfplan` and `tofu apply tfplan`.
4. Lock the providers and commit both lock files:
   `tofu providers lock -platform=linux_amd64 -platform=darwin_arm64` in `infra/oci`
   and in `access/`. CI fails without it.
5. Create the environments `oci` and `agent-backup`, each limited to the branch `main`.
   Do this **before** step 7: an environment GitHub creates on first use has no limit.
6. Add the repository secrets `OCI_TENANCY_OCID`, `OCI_COMPARTMENT_OCID`,
   `OCI_NAMESPACE`, `OCI_IDENTITY_DOMAIN_URL` and `OCI_CI_CLIENT`
   (`<client-id>:<client-secret>`). They are repository secrets because the pull
   request plan needs them; the `apply` identity is protected by its environment.
7. Set the repository variable `TOFU_OCI_ENABLED` to `true`.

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
