# Backup in CI

`.github/workflows/backup-medallion.yml` reads the records bucket of the agent data backup
and runs the Medallion over it (`LAG-ADR-011` phase 4). It is off until the owner does:

1. Commit the Mac's public signing key as `ops/backup/signing.pub.pem`
   (`~/.config/tempo-backup/signing.pub.pem` on the Mac).
2. In the environment `agent-backup`, add `BACKUP_CI_AGE_KEY` (the 1Password document
   `tempo-backup ci`) next to the `OCI_API_*` secrets of `infra/oci/README.md`.
3. Set the repository variable `BACKUP_MEDALLION_ENABLED` to `true`, after the daily
   send is on. Then run the workflow once by hand.

Before step 3, the workflow's `tempo` checkout should be pinned to a commit: it now follows
`main`, and that code runs with the keys.

`quarantine.txt` lists what the owner accepted, so that the run can be green again.
