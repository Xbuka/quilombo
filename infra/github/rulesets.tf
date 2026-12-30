resource "github_repository_ruleset" "main" {
  for_each = var.repos

  depends_on = [github_repository_file.notice]

  name        = "protect-main"
  repository  = github_repository.boiuna[each.key].name
  target      = "branch"
  enforcement = "active"

  conditions {
    ref_name {
      include = ["refs/heads/main"]
      exclude = []
    }
  }

  # Repository admin role (role id 5) may bypass only through pull requests.
  bypass_actors {
    actor_id    = 5
    actor_type  = "RepositoryRole"
    bypass_mode = "pull_request"
  }

  rules {
    creation                = false
    deletion                = true
    non_fast_forward        = true
    required_linear_history = true

    pull_request {
      dismiss_stale_reviews_on_push     = true
      require_code_owner_review         = true
      required_approving_review_count   = 0
      required_review_thread_resolution = true
    }

    required_status_checks {
      strict_required_status_checks_policy = true

      dynamic "required_check" {
        for_each = each.value.required_checks
        content {
          context = required_check.value
        }
      }
    }
  }
}
