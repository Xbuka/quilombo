locals {
  github_actions_app_id = 15368
}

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
      dismiss_stale_reviews_on_push = true
      # Code repos merge on green checks: pr-artifacts carries the review and asks for the
      # owner itself. Repos without that check keep the code owner review.
      require_code_owner_review         = !contains(each.value.required_checks, "pr-artifacts")
      required_approving_review_count   = 0
      required_review_thread_resolution = true
    }

    required_status_checks {
      strict_required_status_checks_policy = true

      dynamic "required_check" {
        for_each = each.value.required_checks
        content {
          context = required_check.value
          # pr-artifacts is a commit status: only the Actions app may satisfy it (LAG-ADR-016).
          integration_id = required_check.value == "pr-artifacts" ? local.github_actions_app_id : null
        }
      }
    }
  }
}

# Every repository pins a `secrets-v*` tag of quilombo in its lefthook.yml, so a
# published tag must never move or disappear. New versions get a new tag.
resource "github_repository_ruleset" "secrets_tags" {
  name        = "protect-secrets-tags"
  repository  = github_repository.boiuna["quilombo"].name
  target      = "tag"
  enforcement = "active"

  conditions {
    ref_name {
      include = ["refs/tags/secrets-v*"]
      exclude = []
    }
  }

  # No bypass actors: changing this takes a reviewed change to this file.
  rules {
    creation         = false
    update           = true
    deletion         = true
    non_fast_forward = true
  }
}
