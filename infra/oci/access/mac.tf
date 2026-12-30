# Upload identity of the Mac: create objects, nothing else. Without OBJECT_OVERWRITE
# it cannot replace an object, and multipart upload is not available to it.
# The API key pair is added by the owner; the private half never leaves the Mac.
resource "oci_identity_user" "mac" {
  compartment_id = var.tenancy_ocid
  name           = "boiuna-backup-mac"
  description    = "Create-only upload of the agent data backup (ADR-011)."
  email          = var.mac_user_email
}

resource "oci_identity_user_capabilities_management" "mac" {
  user_id = oci_identity_user.mac.id

  can_use_api_keys             = true
  can_use_auth_tokens          = false
  can_use_console_password     = false
  can_use_customer_secret_keys = false
  can_use_smtp_credentials     = false
}

resource "oci_identity_group" "mac" {
  compartment_id = var.tenancy_ocid
  name           = "boiuna-backup-writers"
  description    = "May create backup objects."
}

resource "oci_identity_user_group_membership" "mac" {
  group_id = oci_identity_group.mac.id
  user_id  = oci_identity_user.mac.id
}

resource "oci_identity_policy" "mac" {
  compartment_id = var.compartment_ocid
  name           = "boiuna-backup-writers"
  description    = "Create-only access to the two backup buckets."

  statements = [
    for bucket in [var.raw_bucket_name, var.records_bucket_name] :
    "Allow group id ${oci_identity_group.mac.id} to {OBJECT_CREATE} in compartment id ${var.compartment_ocid} where target.bucket.name = '${bucket}'"
  ]
}
