# The owner's approval of a destructive apply. reusable-tofu.yml waits in this
# environment when a plan deletes or replaces something, and refuses to go on if the
# environment has no required reviewer.
data "github_user" "owner" {
  username = "EduardoShibukawa"
}

resource "github_repository_environment" "destroy_approval" {
  repository  = github_repository.boiuna["quilombo"].name
  environment = "destroy-approval"

  # The owner approves runs of his own merges, and admins cannot skip the approval.
  prevent_self_review = false
  can_admins_bypass   = false

  reviewers {
    users = [data.github_user.owner.id]
  }

  deployment_branch_policy {
    protected_branches     = false
    custom_branch_policies = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "github_repository_environment_deployment_policy" "destroy_approval_main" {
  repository     = github_repository.boiuna["quilombo"].name
  environment    = github_repository_environment.destroy_approval.environment
  branch_pattern = "main"
}

# The github stack's credentials are secrets of this environment, open to main only.
# The environment already exists: import it, and keep the protections set on it by hand.
import {
  to = github_repository_environment.github_org
  id = "quilombo:github-org"
}

resource "github_repository_environment" "github_org" {
  repository  = github_repository.boiuna["quilombo"].name
  environment = "github-org"

  deployment_branch_policy {
    protected_branches     = false
    custom_branch_policies = true
  }

  lifecycle {
    prevent_destroy = true
    ignore_changes  = [reviewers, wait_timer, prevent_self_review, can_admins_bypass]
  }
}

resource "github_repository_environment_deployment_policy" "github_org_main" {
  repository     = github_repository.boiuna["quilombo"].name
  environment    = github_repository_environment.github_org.environment
  branch_pattern = "main"
}
