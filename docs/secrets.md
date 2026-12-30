# Keeping secrets out of the Boiuna repositories

## Setup

```bash
git clone https://github.com/Xbuka/<repo> && cd <repo>
mise install
```

`mise install` installs the pinned tools and runs `lefthook install`. Git never runs code
on `clone`, so this one command is needed once per clone.

## Three barriers

| Where | What runs | Can it be skipped? |
| --- | --- | --- |
| `git commit` | gitleaks on the staged files | Yes: `--no-verify`, `LEFTHOOK=0` or never running `mise install` |
| Pull request | the `secret-scan` required check (gitleaks on the whole tree) | Only by a change visible in the diff (workflow, rules copy, `.gitleaksignore`, a `gitleaks:allow` comment) |
| `git push` | GitHub secret scanning push protection (provider tokens only) | Only with an explicit bypass on GitHub |

Push protection knows provider token formats; it does not know the homelab rules (IPs,
hostnames, host:port URLs). Those are enforced by the first two barriers.

## One source of rules

- `Xbuka/quilombo` owns the rules (`.gitleaks.toml`) and the script (`hooks/secret-scan.sh`).
- Each repository pins a quilombo tag (`secrets-v1`) in its `lefthook.yml`. The hook and CI
  run the same script from that tag.
- Each repository keeps a copy of `.gitleaks.toml`, because other tools read it. The script
  fails when the copy differs from the pinned rules.
- Each repository declares the script in its own `lefthook.yml`. If the download from
  quilombo fails, the script is missing and lefthook blocks instead of passing.

## Changing a rule

1. Change `.gitleaks.toml` here, through a pull request.
2. After the merge, create the next tag (`secrets-v2`). Never move an existing tag.
3. In each repository, bump `ref` in `lefthook.yml`, run `lefthook install`, then run the
   `cp` command printed by `mise run secret-scan`, and open a pull request.

`lefthook` pins remotes by branch or tag only (a commit SHA fails to clone), which is why
this uses a tag. A ruleset (`protect-secrets-tags`, in `infra/github/rulesets.tf`) refuses
moving or deleting any `secrets-v*` tag.

## Why this shape

| Option | Why not |
| --- | --- |
| A global `core.hooksPath` installed by `hkit` | Works only on machines that have `hkit`; a visitor gets nothing |
| A hand-written hook in every repository | Seven copies to keep in step, and it still needs an install step |
| `pre-commit` framework | Adds a Python runtime to repositories that do not use one |
| Required workflow from an organization ruleset | Covers CI only, not the commit on the developer machine |

References: [lefthook remotes](https://lefthook.dev/configuration/remotes/),
[mise hooks](https://mise.jdx.dev/hooks.html),
[mise trust](https://mise.jdx.dev/cli/trust.html).

## Limits

- `mise install` still succeeds when the hook could not be installed; it only prints a
  `WARN`. Check with `lefthook check-install`.
- `lefthook install` refuses to run when `core.hooksPath` is set; unset it or use
  `lefthook install --reset-hooks-path`.
- The rules are the union of what the repositories allowed before. Build directories
  (`target`, `deps`, `node_modules` and similar) are skipped, so the script fails if Git
  tracks a file inside one.
- The hook runs `gitleaks` through `mise`. A Git client that has neither `mise` nor
  `gitleaks` on `PATH` is blocked, not skipped.
