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

# Each stack's credentials are secrets of its environment, open to main only. The three
# environments already exist: import them and keep the protections set on them by hand.
locals {
  stack_environments = toset(["github-org", "gcp", "oci"])
}

import {
  for_each = local.stack_environments
  to       = github_repository_environment.stack[each.key]
  id       = "quilombo:${each.key}"
}

resource "github_repository_environment" "stack" {
  for_each = local.stack_environments

  repository  = github_repository.boiuna["quilombo"].name
  environment = each.key

  deployment_branch_policy {
    protected_branches     = false
    custom_branch_policies = true
  }

  lifecycle {
    prevent_destroy = true
    ignore_changes  = [reviewers, wait_timer, prevent_self_review, can_admins_bypass]
  }
}

# A `main` rule made by hand does not fail the apply: GitHub answers with a redirect and
# provider 6.13.0 records policy id 0, so later plans list it as "to add" again, without
# changing anything (integrations/terraform-provider-github#3611).
resource "github_repository_environment_deployment_policy" "stack_main" {
  for_each = local.stack_environments

  repository     = github_repository.boiuna["quilombo"].name
  environment    = github_repository_environment.stack[each.key].environment
  branch_pattern = "main"
}

# The backup job's environment. No import: creating it is an upsert, so the apply works
# whether or not it was already made by hand. It has no reviewers, as the job is scheduled.
resource "github_repository_environment" "agent_backup" {
  repository  = github_repository.boiuna["quilombo"].name
  environment = "agent-backup"

  deployment_branch_policy {
    protected_branches     = false
    custom_branch_policies = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "github_repository_environment_deployment_policy" "agent_backup_main" {
  repository     = github_repository.boiuna["quilombo"].name
  environment    = github_repository_environment.agent_backup.environment
  branch_pattern = "main"
}

# The rules are only added, never removed, so warn about any other one that exists.
data "github_repository_environment_deployment_policies" "stack" {
  for_each = setunion(local.stack_environments, ["agent-backup"])

  repository  = github_repository.boiuna["quilombo"].name
  environment = each.key

  depends_on = [
    github_repository_environment_deployment_policy.stack_main,
    github_repository_environment_deployment_policy.agent_backup_main,
  ]
}

check "stack_environments_main_only" {
  assert {
    condition = alltrue(flatten([
      for env in data.github_repository_environment_deployment_policies.stack :
      [for rule in env.policies : rule.pattern == "main" && rule.type == "branch"]
    ]))
    error_message = "A stack environment also accepts a rule other than main: ${jsonencode({
      for name, env in data.github_repository_environment_deployment_policies.stack :
      name => [for rule in env.policies : rule.pattern]
    })}"
  }
}
