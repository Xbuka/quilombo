# Skill: guided stack bootstrap

Use to start a new service, or to put contracts around an existing system.

## Ask the owner first
1. Name (lowercase slug) and three-letter id prefix.
2. Greenfield or legacy.
3. The NFR trade-off: what improves, what degrades, how it is mitigated.
4. Legacy only: where the source of truth lives.
   - `repo`: this repository; the old tracker becomes history.
   - `external`: Jira or ServiceNow stays; contracts cite ticket ids.
   - `linkage`: both stay; commit SHAs and ticket ids connect them.

Note the time of the first question and pass it as `--started-at`, so
`onboarding_minutes` covers the whole session and not only file generation.

## Run
```sh
bun scripts/bootstrap.ts --name my-service --prefix MYS --mode greenfield \
  --improves "..." --degrades "..." --mitigation "..." \
  --started-at 2026-01-01T00:00:00Z --out ../my-service
```

Then, inside the new folder: `mise run test`, `mise run validate-adlc`,
`mise run secret-scan`. The duration is written to `.storage/onboarding.json`.

The command creates local files only. Creating the GitHub repository and
deploying are separate steps that need the owner.
