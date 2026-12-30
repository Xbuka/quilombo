#!/usr/bin/env bash
# Print one "<address> <actions>" line for every resource a plan creates, updates,
# deletes, replaces or imports. Reads `tofu show -json <planfile>` on stdin.
# Addresses only, never values.
set -euo pipefail
jq -r '.resource_changes[]?
  | select((.change.actions != ["no-op"] and .change.actions != ["read"]) or .change.importing != null)
  | "\(.address) \(.change.actions | join("+"))\(if .change.importing then "+import" else "" end)"' | LC_ALL=C sort
