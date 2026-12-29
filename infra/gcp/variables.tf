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

variable "github_repository" {
  description = "Only workflows of this repository, on main, can use the deploy account."
  type        = string
  default     = "Xbuka/quilombo"
}
