#!/usr/bin/env bash
# End to end: real OpenTofu plans and applies on a throwaway local stack (no provider, no
# cloud, no cost) through the same script the apply uses to ask for approval.
# Usage: tofu_destroy.sh <log-file>
set -euo pipefail
LOG="$(realpath -m "${1:?usage: tofu_destroy.sh <log-file>}")"
DESTROYS="$(cd "$(dirname "$0")/.." && pwd)/tofu_destroys.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cd "$WORK"
: > "$LOG"

stack() { # stack <trigger of a> <keep b: yes|no>
  cat > main.tf <<HCL
resource "terraform_data" "a" {
  triggers_replace = "$1"
}
HCL
  if [ "$2" = yes ]; then echo 'resource "terraform_data" "b" {}' >> main.tf; fi
}
check() { # check <case> <expected lines>
  tofu plan -input=false -no-color -out=tfplan >> "$LOG"
  local got
  got="$(tofu show -json tfplan | bash "$DESTROYS")"
  printf '\n## %s\nexpected: %s\ngot:      %s\n' "$1" "${2:-nothing}" "${got:-nothing}" | tee -a "$LOG"
  if [ "$got" != "$2" ]; then echo "FAIL: $1" | tee -a "$LOG"; exit 1; fi
}

stack one yes
tofu init -input=false -no-color >> "$LOG"
check "creating asks for nothing" ""
tofu apply -input=false -no-color tfplan >> "$LOG"
check "no change asks for nothing" ""
stack one no
check "deleting is listed" "terraform_data.b delete"
stack two yes
check "replacing is listed" "terraform_data.a delete+create"
stack two no
check "both are listed" "$(printf 'terraform_data.a delete+create\nterraform_data.b delete')"
tofu apply -input=false -no-color tfplan >> "$LOG"
check "after the approved apply nothing is left" ""
printf '\nPASS\n' | tee -a "$LOG"
