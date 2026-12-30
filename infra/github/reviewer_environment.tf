# The reviewer app key is a secret of this environment, open to main only, in every
# repository that runs auto-review.
locals {
  reviewed_repos = toset([for name in keys(var.repos) : name if name != ".github"])
}

resource "github_repository_environment" "reviewer" {
  for_each = local.reviewed_repos

  repository  = github_repository.boiuna[each.key].name
  environment = "reviewer"

  deployment_branch_policy {
    protected_branches     = false
    custom_branch_policies = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "github_repository_environment_deployment_policy" "reviewer_main" {
  for_each = local.reviewed_repos

  repository     = github_repository.boiuna[each.key].name
  environment    = github_repository_environment.reviewer[each.key].environment
  branch_pattern = "main"
}
