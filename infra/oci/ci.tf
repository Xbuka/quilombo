# CI identity: a GitHub OIDC token is exchanged for a short-lived OCI session token
# (UPST) that impersonates a service user. The exchange also requires the OAuth
# client secret of a confidential application, which the owner creates by hand and
# keeps as a GitHub environment secret.
resource "oci_identity_domains_user" "ci" {
  idcs_endpoint = var.identity_domain_url
  schemas = [
    "urn:ietf:params:scim:schemas:core:2.0:User",
    "urn:ietf:params:scim:schemas:oracle:idcs:extension:user:User",
  ]
  user_name = "boiuna-backup-ci"

  urnietfparamsscimschemasoracleidcsextensionuser_user {
    service_user = true
  }
}

resource "oci_identity_domains_identity_propagation_trust" "github" {
  idcs_endpoint = var.identity_domain_url
  schemas       = ["urn:ietf:params:scim:schemas:oracle:idcs:IdentityPropagationTrust"]
  name          = "boiuna-backup-github"
  type          = "JWT"
  active        = true

  issuer              = "https://token.actions.githubusercontent.com"
  public_key_endpoint = "https://token.actions.githubusercontent.com/.well-known/jwks"
  oauth_clients       = [var.ci_oauth_client_id]
  client_claim_name   = "aud"
  client_claim_values = [var.oidc_audience]

  subject_type        = "User"
  allow_impersonation = true

  impersonation_service_users {
    rule  = "sub eq ${var.github_subject}"
    value = oci_identity_domains_user.ci.id
  }
}

resource "oci_identity_group" "ci" {
  compartment_id = var.tenancy_ocid
  name           = "boiuna-backup-readers"
  description    = "May read the run record bucket."
}

resource "oci_identity_user_group_membership" "ci" {
  group_id = oci_identity_group.ci.id
  user_id  = oci_identity_domains_user.ci.ocid
}

resource "oci_identity_policy" "ci" {
  compartment_id = var.compartment_ocid
  name           = "boiuna-backup-readers"
  description    = "Read-only access to the records bucket. Nothing on the raw bucket."

  # `read objects` covers listing (OBJECT_INSPECT) and download (OBJECT_READ).
  statements = [
    "Allow group id ${oci_identity_group.ci.id} to read objects in compartment id ${var.compartment_ocid} where target.bucket.name = '${oci_objectstorage_bucket.backup["records"].name}'",
  ]
}
