# NOTICE for new repositories. It is written once, before protect-main exists
# (rulesets.tf depends on it), so no ruleset bypass is needed.
resource "github_repository_file" "notice" {
  for_each = { for name, repo in var.repos : name => repo if repo.seed_license }

  repository     = github_repository.boiuna[each.key].name
  branch         = "main"
  file           = "NOTICE"
  content        = <<-EOT
    Boiuna — Copyright 2026 Eduardo Shibukawa

    ${each.key} is part of the Boiuna platform (https://github.com/Xbuka).
  EOT
  commit_message = "docs: add NOTICE"

  lifecycle {
    ignore_changes = all
  }
}
