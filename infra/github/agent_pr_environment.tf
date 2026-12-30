# The key of the app that opens agent pull requests is a secret of this environment, so only a
# run from main can read it (LAG-ADR-021). The secret itself is set by hand and never enters
# the state. The app and its installation are manual too.
resource "github_repository_environment" "agent_pr" {
  for_each = var.repos

  repository  = github_repository.boiuna[each.key].name
  environment = "agent-pr"

  deployment_branch_policy {
    protected_branches     = false
    custom_branch_policies = true
  }
}

resource "github_repository_environment_deployment_policy" "agent_pr_main" {
  for_each = var.repos

  repository     = github_repository.boiuna[each.key].name
  environment    = github_repository_environment.agent_pr[each.key].environment
  branch_pattern = "main"
}
