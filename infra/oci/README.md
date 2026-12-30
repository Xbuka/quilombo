# Agent data backup storage (`ADR-011`, `QUI-S-015`)

OpenTofu for the OCI side of the encrypted off-host backup: a `raw` and a `records`
bucket, a create-only identity for the Mac and a read-only identity for CI.

**The owner applies this by hand.** CI only formats and validates it, so merging a
change applies nothing.

## Access

| Identity | Raw bucket | Records bucket |
| --- | --- | --- |
| Mac (`boiuna-backup-mac`) | create | create |
| CI (`boiuna-backup-ci`) | none | list and read |

- `PutObject` on a new name needs only `OBJECT_CREATE`; replacing an object needs
  `OBJECT_OVERWRITE`, which is not granted. Uploads should still send
  `if-none-match: *`.
- Multipart upload needs `OBJECT_OVERWRITE`, so the Mac sends one `PutObject` per
  object. The limit of a single `PutObject` is 50 GiB.
- Policies only add up: the grants above hold only while no other policy or group
  gives these users more. Review the tenancy policies before the first apply.
- The buckets use Oracle-managed encryption; confidentiality comes from `age`.

## Storage tier and room

The tenancy is Always Free only (owner, 2026-12-29): 20 GB are shared by Standard,
Infrequent Access and Archive, the OpenTofu state included. `raw_storage_tier` is
therefore `Standard`: Archive would add no room, and would bring a restore of up to
one hour before any download and a 90-day minimum retention. The tier cannot be
changed later. If the tenancy becomes paid, the free room changes: revisit `ADR-012`.

## Before the first apply (owner)

1. In the Default identity domain, create a confidential application with only the
   client credentials grant and no app roles. Keep its client ID and secret. A Free
   domain allows two such custom applications.
2. Get the `sub` claim of the future job. Repositories created after 2026-07-15 use
   `repo:<owner>@<id>/<repo>@<id>:...`; confirm the exact value from a real token,
   since GitHub documents the immutable form with a branch example only.

## Apply (owner)

The state credentials are the ones described in `../github/README.md`. The OCI
provider uses your own profile in `~/.oci/config` (an API key of an administrator).

```bash
cd infra/oci
cp terraform.tfvars.example terraform.tfvars   # then fill it in
tofu init
tofu plan -out=tfplan
tofu apply tfplan
```

Commit the `.terraform.lock.hcl` that `tofu init` writes.

## After the apply

- Mac (phase 3): create an API key pair on the Mac, add the public key to
  `boiuna-backup-mac`, and keep the private key in the Keychain.
- CI (phase 4): create the GitHub environment `agent-backup`, limited to `main`, and
  store in it the OAuth client ID and secret, the identity domain URL, the tenancy
  OCID, the namespace and the records bucket name. No OCI API key is stored.

## Retention

Nothing is deleted by age. `raw_retention_days` and `records_retention_days` default
to `0` (no rule), because a rule also blocks the owner from removing junk uploaded
with a stolen credential. A rule left unlocked can be removed by an administrator.
This stack never locks one.

## What this trusts

- The state shares `boiuna-tfstate`, whose key pair is also used by pull request jobs
  of this repository. It holds OCIDs and the namespace, no secret or private key.
- The client secret alone does not give access to data: the exchange also needs a
  GitHub token whose `sub` and `aud` match the trust.
