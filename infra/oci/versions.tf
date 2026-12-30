terraform {
  required_version = ">= 1.10.0"

  # Same bucket as the other Boiuna stacks, own key (see README). The endpoint and
  # credentials come from the environment, never from Git.
  backend "s3" {
    bucket                      = "boiuna-tfstate"
    key                         = "oci-agent-backup/terraform.tfstate"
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
    oci = {
      source  = "oracle/oci"
      version = "~> 7.0"
    }
  }
}

# Locally: the owner's API key profile. In CI: a session token profile written by
# ci_login.sh. No credential is declared here.
provider "oci" {
  region              = var.region
  auth                = var.auth
  config_file_profile = var.config_file_profile
}
