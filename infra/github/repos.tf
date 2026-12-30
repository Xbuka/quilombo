resource "github_repository" "boiuna" {
  for_each = var.repos

  name                   = each.key
  description            = each.value.description
  visibility             = each.value.visibility
  topics                 = each.value.topics
  has_issues             = true
  has_projects           = true
  has_wiki               = false
  allow_merge_commit     = false
  allow_squash_merge     = true
  allow_rebase_merge     = false
  delete_branch_on_merge = true
  # Auto-merge waits for the required checks, so only repos that require pr-artifacts allow it.
  allow_auto_merge = contains(each.value.required_checks, "pr-artifacts")

  # Creation-only: the first commit carries the Apache-2.0 LICENSE.
  auto_init        = each.value.seed_license ? true : null
  license_template = each.value.seed_license ? "apache-2.0" : null

  security_and_analysis {
    secret_scanning {
      status = "enabled"
    }
    secret_scanning_push_protection {
      status = "enabled"
    }
  }

  lifecycle {
    prevent_destroy = true
    ignore_changes  = [auto_init, license_template]
  }
}

resource "github_repository_vulnerability_alerts" "boiuna" {
  for_each = var.repos

  repository = github_repository.boiuna[each.key].name
}

locals {
  repo_labels = merge([
    for repo_name in keys(var.repos) : {
      for label_name, label in var.plane2_labels : "${repo_name}:${label_name}" => {
        repo        = repo_name
        name        = label_name
        color       = label.color
        description = label.description
      }
    }
  ]...)
}

resource "github_issue_label" "plane2" {
  for_each = local.repo_labels

  repository  = github_repository.boiuna[each.value.repo].name
  name        = each.value.name
  color       = each.value.color
  description = each.value.description
}
