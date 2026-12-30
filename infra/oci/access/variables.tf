variable "region" {
  type    = string
  default = "sa-saopaulo-1"
}

variable "auth" {
  description = "Provider authentication: ApiKey, or SecurityToken after `oci session authenticate`."
  type        = string
  default     = "SecurityToken"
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
  description = "Existing compartment that holds the buckets and these policies."
  type        = string
  sensitive   = true
}

variable "identity_domain_url" {
  description = "URL of the Default identity domain (Identity > Domains > Domain URL)."
  type        = string
  sensitive   = true
}

# Must match the names in ../variables.tf.
variable "raw_bucket_name" {
  type    = string
  default = "boiuna-backup-raw"
}

variable "records_bucket_name" {
  type    = string
  default = "boiuna-backup-records"
}

variable "mac_user_email" {
  description = "E-mail of the Mac upload user, if the identity domain requires one."
  type        = string
  default     = null
  sensitive   = true
}

variable "github_repository_subject" {
  description = "Repository part of the GitHub `sub` claim: repo:<owner>@<owner-id>/<repo>@<repo-id>."
  type        = string

  validation {
    condition     = can(regex("^repo:[^*: ]+/[^*: ]+$", var.github_repository_subject))
    error_message = "github_repository_subject must name one repository, without wildcards or a suffix."
  }
}

variable "oidc_audience" {
  description = "Audience the workflows request for their GitHub OIDC token."
  type        = string
  default     = "boiuna-oci"
}
