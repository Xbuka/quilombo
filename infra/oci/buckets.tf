# Two buckets, so that the CI grant does not depend on an object name (ADR-011 §3).
# No lifecycle policy: nothing is deleted by age.
data "oci_objectstorage_namespace" "this" {
  compartment_id = var.tenancy_ocid
}

locals {
  buckets = {
    raw = {
      name           = var.raw_bucket_name
      storage_tier   = var.raw_storage_tier
      retention_days = var.raw_retention_days
    }
    records = {
      name           = var.records_bucket_name
      storage_tier   = "Standard"
      retention_days = var.records_retention_days
    }
  }
}

resource "oci_objectstorage_bucket" "backup" {
  for_each = local.buckets

  compartment_id = var.compartment_ocid
  namespace      = data.oci_objectstorage_namespace.this.namespace
  name           = each.value.name

  access_type           = "NoPublicAccess"
  storage_tier          = each.value.storage_tier
  auto_tiering          = "Disabled"
  object_events_enabled = false

  # The upload credential cannot overwrite, and retention rules require versioning off.
  versioning = "Disabled"

  dynamic "retention_rules" {
    for_each = each.value.retention_days > 0 ? [each.value.retention_days] : []
    content {
      display_name = "minimum-retention"
      duration {
        time_amount = retention_rules.value
        time_unit   = "DAYS"
      }
    }
  }

  lifecycle {
    prevent_destroy = true
  }
}
