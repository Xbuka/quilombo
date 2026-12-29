variable "project_id" {
  description = "Existing Google Cloud project that hosts the test. It is shared and not managed here."
  type        = string
}

variable "project_number" {
  description = "Numeric ID of the same project."
  type        = string
}

variable "billing_account_id" {
  description = "Billing account that owns the budget alert. Never commit it."
  type        = string
}

variable "budget_id" {
  description = "ID of the existing budget, used only to import it."
  type        = string
}

variable "github_repository_id" {
  description = "Numeric ID of the only repository whose workflows, on main, can use the deploy account (Xbuka/quilombo)."
  type        = string
  default     = "1515064709"
}

variable "github_owner_id" {
  description = "Numeric ID of the organization that owns that repository (Xbuka)."
  type        = string
  default     = "372423647"
}
