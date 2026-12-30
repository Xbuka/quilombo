# CI identities. A GitHub OIDC token is exchanged for a short-lived OCI session token
# (UPST) that impersonates one service user, chosen by the `sub` claim. The exchange
# also requires the client ID and secret of the confidential application below. The
# secret is stored in this stack's state.
#
# `apply` and `records` rely on their GitHub environments being limited to `main`:
# create those environments before the first run.

locals {
  buckets    = [var.raw_bucket_name, var.records_bucket_name]
  any_bucket = "any {${join(", ", [for b in local.buckets : "target.bucket.name = '${b}'"])}}"

  identities = {
    apply = {
      subject = "${var.github_repository_subject}:environment:oci"
      # The first apply is the owner's, so no BUCKET_CREATE. Also no BUCKET_DELETE,
      # object permission or retention rule permission.
      grant = "{BUCKET_INSPECT, BUCKET_READ, BUCKET_UPDATE}"
      what  = "buckets"
      where = local.any_bucket
    }
    plan = {
      subject = "${var.github_repository_subject}:pull_request"
      grant   = "{BUCKET_INSPECT, BUCKET_READ}"
      what    = "buckets"
      where   = local.any_bucket
    }
    records = {
      subject = "${var.github_repository_subject}:environment:agent-backup"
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

# One trust per issuer: each rule maps one exact subject to one service user.
resource "oci_identity_domains_identity_propagation_trust" "github" {
  idcs_endpoint = var.identity_domain_url
  schemas       = ["urn:ietf:params:scim:schemas:oracle:idcs:IdentityPropagationTrust"]
  name          = "boiuna-github-actions"
  type          = "JWT"
  active        = true

  issuer              = "https://token.actions.githubusercontent.com"
  public_key_endpoint = "https://token.actions.githubusercontent.com/.well-known/jwks"
  oauth_clients       = [oci_identity_domains_app.ci.name]
  client_claim_name   = "aud"
  client_claim_values = [var.oidc_audience]

  subject_type        = "User"
  allow_impersonation = true

  dynamic "impersonation_service_users" {
    for_each = local.identities
    content {
      rule  = "sub eq ${impersonation_service_users.value.subject}"
      value = oci_identity_domains_user.ci[impersonation_service_users.key].id
    }
  }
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
