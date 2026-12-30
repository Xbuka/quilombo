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

variable "ci_user_emails" {
  description = "E-mail of each CI user, by job name (apply, records). The identity domain requires a unique one."
  type        = map(string)
}
