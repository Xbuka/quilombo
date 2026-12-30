#!/usr/bin/env bash
# Print one "<address> <actions>" line for every resource a plan deletes or replaces.
# Reads `tofu show -json <planfile>` on stdin. Addresses only, never values.
set -euo pipefail
jq -r '.resource_changes[]? | select(.change.actions | index("delete"))
  | "\(.address) \(.change.actions | join("+"))"' | LC_ALL=C sort
