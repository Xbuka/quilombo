#!/usr/bin/env bash
# Writes the ~/.oci/config profile the provider reads, from the API key of the job's
# environment. Prints no secret. Fails closed when any of the four inputs is missing.
set -euo pipefail
: "${OCI_API_KEY:?}" "${OCI_API_USER_OCID:?}" "${OCI_API_FINGERPRINT:?}" "${OCI_TENANCY_OCID:?}"

umask 077
dir="$HOME/.oci"
mkdir -p "$dir"
printf '%s\n' "$OCI_API_KEY" > "$dir/key.pem"

printf '[DEFAULT]\ntenancy=%s\nuser=%s\nregion=sa-saopaulo-1\nfingerprint=%s\nkey_file=%s\n' \
  "$OCI_TENANCY_OCID" "$OCI_API_USER_OCID" "$OCI_API_FINGERPRINT" "$dir/key.pem" > "$dir/config"
