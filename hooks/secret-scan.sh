#!/bin/sh
# The one secret check of the Boiuna repos: run by the Git hook and by CI.
# Usage: secret-scan.sh staged|tree
# The rules are the .gitleaks.toml next to this script, i.e. the quilombo
# version that the calling repo pins in its lefthook.yml.
set -eu

mode="${1:?usage: secret-scan.sh staged|tree}"
rules="$(cd "$(dirname "$0")/.." && pwd)/.gitleaks.toml"
cd "$(git rev-parse --show-toplevel)"

# Other tools read the repo's own .gitleaks.toml, so it must be an exact copy.
if [ -f .gitleaks.toml ] && ! cmp -s "$rules" .gitleaks.toml; then
  echo "secret-scan: .gitleaks.toml differs from the pinned quilombo rules." >&2
  echo "secret-scan: restore it with: cp '$rules' .gitleaks.toml" >&2
  exit 1
fi

# Prefer the version pinned here over whatever is on PATH.
if command -v mise >/dev/null 2>&1; then
  set -- mise x gitleaks@8.28.0 -- gitleaks
elif command -v gitleaks >/dev/null 2>&1; then
  set -- gitleaks
else
  echo "secret-scan: gitleaks not found; run 'mise install' in this repo." >&2
  exit 1
fi

# A path allowlisted as build output must never hide a tracked file.
tracked="$(git ls-files -- ':(glob)**/node_modules/**' ':(glob)**/_build/**' ':(glob)**/target/**' \
  ':(glob)**/deps/**' ':(glob)**/.venv/**' ':(glob)**/.storage/**' ':(glob)**/__pycache__/**')"
if [ -n "$tracked" ]; then
  echo "secret-scan: tracked files inside directories the scanner ignores:" >&2
  echo "$tracked" >&2
  exit 1
fi

case "$mode" in
  staged)
    # Scan the staged files themselves. 'gitleaks git' parses 'git diff' output and
    # passes when colour is forced on, the diff fails or a path is marked -diff.
    repo="$PWD"
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT INT TERM
    git diff --cached --name-only -z --diff-filter=d >"$tmp/list"
    mkdir "$tmp/tree"
    git checkout-index -z --stdin --prefix="$tmp/tree/" <"$tmp/list"
    if [ -f .gitleaksignore ]; then cp .gitleaksignore "$tmp/tree/"; fi
    cd "$tmp/tree"
    status=0
    "$@" detect --no-git --source . --config "$rules" --no-banner --redact || status=$?
    cd "$repo"
    exit "$status"
    ;;
  tree) exec "$@" detect --no-git --source . --config "$rules" --no-banner --redact ;;
  *) echo "secret-scan: unknown mode '$mode'" >&2; exit 2 ;;
esac
