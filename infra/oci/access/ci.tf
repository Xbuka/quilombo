# CI identities of the backup. Each job signs with the API key of its own user, kept
# as a secret of a GitHub environment limited to `main`.

locals {
  buckets    = [var.raw_bucket_name, var.records_bucket_name]
  any_bucket = "any {${join(", ", [for b in local.buckets : "target.bucket.name = '${b}'"])}}"

  key_identities = toset(["apply", "records"])

  identities = {
    apply = {
      # The first apply is the owner's, so no BUCKET_CREATE. Also no BUCKET_DELETE,
      # object permission or retention rule permission.
      grant = "{BUCKET_INSPECT, BUCKET_READ, BUCKET_UPDATE}"
      what  = "buckets"
      where = local.any_bucket
    }
    plan = {
      grant = "{BUCKET_INSPECT, BUCKET_READ}"
      what  = "buckets"
      where = local.any_bucket
    }
    records = {
      # `read objects` covers listing (OBJECT_INSPECT) and download (OBJECT_READ).
      grant = "read"
      what  = "objects"
      where = "target.bucket.name = '${var.records_bucket_name}'"
    }
  }
}

resource "oci_identity_domains_user" "ci" {
  for_each = local.identities

  idcs_endpoint = var.identity_domain_url
  schemas = [
    "urn:ietf:params:scim:schemas:core:2.0:User",
    "urn:ietf:params:scim:schemas:oracle:idcs:extension:user:User",
  ]
  user_name = "boiuna-backup-${each.key}"

  urnietfparamsscimschemasoracleidcsextensionuser_user {
    service_user = true
  }
}

# Client of the token exchange: client credentials only, no app roles.
resource "oci_identity_domains_app" "ci" {
  idcs_endpoint = var.identity_domain_url
  schemas       = ["urn:ietf:params:scim:schemas:oracle:idcs:App"]
  display_name  = "boiuna-github-actions"

  based_on_template {
    value = "CustomWebAppTemplateId"
  }

  active          = true
  is_oauth_client = true
  client_type     = "confidential"
  allowed_grants  = ["client_credentials"]
  attribute_sets  = ["all"]
}

# A tenancy takes one trust per token issuer and another project already holds the
# one for GitHub, so CI signs with API keys. Service users cannot hold API keys, hence
# regular users. The owner creates the key pairs; they are not in this state. `plan`
# has no user: a pull request job cannot reach secrets of environments limited to main.
# The service users and the application above are unused and can be removed later.
resource "oci_identity_user" "ci" {
  for_each = local.key_identities

  compartment_id = var.tenancy_ocid
  name           = "boiuna-backup-ci-${each.key}"
  description    = "GitHub Actions ${each.key} job of the agent data backup."
  email          = var.ci_user_emails[each.key]
}

resource "oci_identity_user_capabilities_management" "ci" {
  for_each = local.key_identities

  user_id = oci_identity_user.ci[each.key].id

  can_use_api_keys             = true
  can_use_auth_tokens          = false
  can_use_console_password     = false
  can_use_customer_secret_keys = false
  can_use_smtp_credentials     = false
}

resource "oci_identity_user_group_membership" "ci_key" {
  for_each = local.key_identities

  group_id = oci_identity_group.ci[each.key].id
  user_id  = oci_identity_user.ci[each.key].id
}

resource "oci_identity_group" "ci" {
  for_each = local.identities

  compartment_id = var.tenancy_ocid
  name           = "boiuna-backup-${each.key}"
  description    = "GitHub Actions identity of the agent data backup."
}

resource "oci_identity_user_group_membership" "ci" {
  for_each = local.identities

  group_id = oci_identity_group.ci[each.key].id
  user_id  = oci_identity_domains_user.ci[each.key].ocid
}

resource "oci_identity_policy" "ci" {
  for_each = local.identities

  compartment_id = var.compartment_ocid
  name           = "boiuna-backup-${each.key}"
  description    = "Access of the ${each.key} job, limited to the backup buckets."

  statements = [
    each.value.grant == "read"
    ? "Allow group id ${oci_identity_group.ci[each.key].id} to read ${each.value.what} in compartment id ${var.compartment_ocid} where ${each.value.where}"
    : "Allow group id ${oci_identity_group.ci[each.key].id} to ${each.value.grant} in compartment id ${var.compartment_ocid} where ${each.value.where}",
  ]
}
