# Applied by the owner only, never by CI: it grants CI its own access.
terraform {
  required_version = ">= 1.10.0"

  backend "s3" {
    bucket                      = "boiuna-tfstate"
    key                         = "gcp-ci-access/terraform.tfstate"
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
      version = "8.12.0"
    }
  }
}

provider "google" {
  project = var.project_id
}
