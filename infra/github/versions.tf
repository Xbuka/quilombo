terraform {
  required_version = ">= 1.10.0"

  backend "s3" {
    bucket                      = "boiuna-tfstate"
    key                         = "github-org/terraform.tfstate"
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
    github = {
      source  = "integrations/github"
      version = "6.13.0"
    }
    restapi = {
      source  = "Mastercard/restapi"
      version = "3.0.1"
    }
  }
}

provider "github" {
  owner = var.github_org
}
