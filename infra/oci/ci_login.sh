#!/usr/bin/env bash
# Exchanges the job's GitHub OIDC token for a short-lived OCI session token and
# writes the ~/.oci/config profile the provider reads. Prints no token.
set -euo pipefail
: "${ACTIONS_ID_TOKEN_REQUEST_URL:?needs id-token: write}"
: "${OCI_IDENTITY_DOMAIN_URL:?}" "${OCI_CI_CLIENT:?}" "${OCI_TENANCY_OCID:?}"

umask 077
dir="$HOME/.oci"
mkdir -p "$dir"
openssl genrsa -out "$dir/key.pem" 2048 2>/dev/null
public_key="$(openssl rsa -in "$dir/key.pem" -pubout -outform DER 2>/dev/null | base64 -w0)"
fingerprint="$(openssl rsa -in "$dir/key.pem" -pubout -outform DER 2>/dev/null | openssl md5 -c | awk '{print $NF}')"

jwt="$(printf 'header = "Authorization: bearer %s"\n' "$ACTIONS_ID_TOKEN_REQUEST_TOKEN" |
  curl -fsS -K - "${ACTIONS_ID_TOKEN_REQUEST_URL}&audience=boiuna-oci" | jq -r .value)"
echo "::add-mask::$jwt"

token="$(printf 'user = "%s"\n' "$OCI_CI_CLIENT" |
  curl -fsS -K - "${OCI_IDENTITY_DOMAIN_URL%/}/oauth2/v1/token" \
    --data-urlencode "grant_type=urn:ietf:params:oauth:grant-type:token-exchange" \
    --data-urlencode "requested_token_type=urn:oci:token-type:oci-upst" \
    --data-urlencode "public_key=$public_key" \
    --data-urlencode "subject_token=$jwt" \
    --data-urlencode "subject_token_type=jwt" | jq -r .token)"
[ -n "$token" ] && [ "$token" != "null" ]
echo "::add-mask::$token"
printf '%s' "$token" > "$dir/token"

printf '[DEFAULT]\ntenancy=%s\nregion=sa-saopaulo-1\nfingerprint=%s\nkey_file=%s\nsecurity_token_file=%s\n' \
  "$OCI_TENANCY_OCID" "$fingerprint" "$dir/key.pem" "$dir/token" > "$dir/config"
