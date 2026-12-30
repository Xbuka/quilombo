variable "region" {
  description = "Region of the buckets. Always Free Object Storage applies to the home region."
  type        = string
}

variable "config_file_profile" {
  description = "Profile in ~/.oci/config used by the owner to apply this stack."
  type        = string
  default     = "DEFAULT"
}

variable "tenancy_ocid" {
  description = "Tenancy OCID. Users and groups live at the tenancy level."
  type        = string
  sensitive   = true
}

variable "compartment_ocid" {
  description = "Existing compartment that holds the buckets and their policies."
  type        = string
  sensitive   = true
}

variable "identity_domain_url" {
  description = "URL of the Default identity domain (Identity > Domains > Domain URL)."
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

variable "mac_user_email" {
  description = "E-mail of the Mac upload user, if the identity domain requires one."
  type        = string
  default     = null
  sensitive   = true
}

variable "ci_oauth_client_id" {
  description = "Client ID of the confidential application the owner creates for the token exchange. The client secret never enters this stack."
  type        = string
}

variable "github_subject" {
  description = "Exact `sub` claim of the CI job allowed to read records: one repository and one GitHub environment."
  type        = string

  validation {
    condition     = can(regex("^repo:[^* ]+:environment:[^* ]+$", var.github_subject))
    error_message = "github_subject must name one repository and one environment, without wildcards."
  }
}

variable "oidc_audience" {
  description = "Audience the workflow requests for its GitHub OIDC token."
  type        = string
  default     = "boiuna-agent-backup"
}
