terraform {
  required_version = ">= 1.10.0"

  # Same bucket as the other Boiuna stacks, own key (see README). The endpoint and
  # credentials come from the environment, never from Git.
  backend "s3" {
    bucket                      = "boiuna-tfstate"
    key                         = "gcp-ec2-test/terraform.tfstate"
    region                      = "sa-saopaulo-1"
    use_lockfile                = true
    use_path_style              = true
    skip_credentials_validation = true
    skip_requesting_account_id  = true
    skip_metadata_api_check     = true
    skip_region_validation      = true
    skip_s3_checksum            = true
  }

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "6.50.0"
    }
  }
}

provider "google" {
  project = var.project_id
}

# The Billing Budgets API needs a quota project when called with user credentials.
# Only the budget uses it: with the override, project reads would also require the
# Cloud Resource Manager API, which is not enabled in this project.
provider "google" {
  alias   = "budget"
  project = var.project_id

  billing_project       = var.project_id
  user_project_override = true
}
