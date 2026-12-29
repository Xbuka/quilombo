variable "project_id" {
  type = string
}

variable "billing_account_id" {
  description = "Never commit it."
  type        = string
}

variable "github_repository" {
  type    = string
  default = "Xbuka/quilombo"
}

variable "github_repository_id" {
  type    = string
  default = "1515064709"
}

variable "github_owner_id" {
  type    = string
  default = "372423647"
}
