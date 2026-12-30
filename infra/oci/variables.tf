variable "region" {
  description = "Region of the buckets. Always Free Object Storage applies to the home region."
  type        = string
  default     = "sa-saopaulo-1"
}

variable "auth" {
  description = "Provider authentication: ApiKey in CI, SecurityToken after `oci session authenticate`."
  type        = string
  default     = "ApiKey"
}

variable "config_file_profile" {
  description = "Profile in ~/.oci/config."
  type        = string
  default     = "DEFAULT"
}

variable "compartment_ocid" {
  description = "Existing compartment that holds the buckets."
  type        = string
  sensitive   = true
}

# A variable and not a data source: bucket IDs contain it, and a secret is masked in
# public CI logs.
variable "namespace" {
  description = "Object Storage namespace of the tenancy (oci os ns get)."
  type        = string
  sensitive   = true
}

variable "raw_bucket_name" {
  type    = string
  default = "boiuna-backup-raw"
}

variable "records_bucket_name" {
  type    = string
  default = "boiuna-backup-records"
}

# Always Free only tenancy: 20 GB are shared by Standard, Infrequent Access and
# Archive, so Archive adds no room and only brings restore delay and a 90-day minimum.
variable "raw_storage_tier" {
  description = "Default tier of the raw bucket: Standard or Archive. It cannot be changed after creation."
  type        = string
  default     = "Standard"

  validation {
    condition     = contains(["Standard", "Archive"], var.raw_storage_tier)
    error_message = "raw_storage_tier must be Standard or Archive."
  }
}

variable "raw_retention_days" {
  description = "Retention rule of the raw bucket, in days. 0 declares no rule."
  type        = number
  default     = 0
}

variable "records_retention_days" {
  description = "Retention rule of the records bucket, in days. 0 declares no rule."
  type        = number
  default     = 0
}
