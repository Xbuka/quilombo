#!/usr/bin/env bash
# Reads `tofu show -json <planfile>` on stdin and prints what the owner approves: one
# "<address> <actions>" line for every resource a plan creates, updates, deletes,
# replaces, forgets, imports or moves, one for every changed output, and a digest of
# those changes, so that two plans with the same lines and other values differ.
# Prints no value. Prints nothing when there is no change. Fails on anything that is not
# a plan.
set -euo pipefail
plan="$(cat)"
jq -e '.format_version' <<<"$plan" >/dev/null || { echo "not a plan" >&2; exit 1; }

changed='
  def resources: (.resource_changes // [])[]
    | select((.change.actions != ["no-op"] and .change.actions != ["read"])
        or .change.importing != null or .previous_address != null);
  def outputs: (.output_changes // {}) | to_entries[] | select(.value.actions != ["no-op"]);
'
lines="$(jq -r "$changed"'
  (resources | "\(.address) \(.change.actions | join("+"))\(if .change.importing then "+import" else "" end)\(if .previous_address then "+move" else "" end)"),
  (outputs | "output.\(.key) \(.value.actions | join("+"))")' <<<"$plan" | LC_ALL=C sort)"
[ -n "$lines" ] || exit 0
digest="$(jq -cS "$changed"'
  [([resources] | sort_by(.address)), [outputs]]
  | [.[0] | map({address, previous_address, change}), .[1]]' <<<"$plan" | sha256sum)"
printf '%s\ndigest %s\n' "$lines" "${digest%% *}"
