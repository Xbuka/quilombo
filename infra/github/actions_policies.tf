# GitHub blocks `pull_request_target` in public repositories unless an Actions policy allows
# it. These two workflows need it: they run from `main`, so a pull request cannot edit its
# own reviewer or judge, and they never check out or execute the pull request. The policy
# names the two files, so the default block still holds for every other workflow. The
# provider has no resource for Actions policies, hence the REST API.
resource "restapi_object" "pull_request_target_policy" {
  for_each = toset(["quilombo", "lago"])

  path                    = "/repos/${var.github_org}/${github_repository.boiuna[each.key].name}/actions/policies"
  id_attribute            = "id"
  create_method           = "POST"
  update_method           = "PUT"
  destroy_method          = "DELETE"
  ignore_server_additions = true

  data = jsonencode({
    name        = "allow-pull-request-target-for-reviewers"
    enforcement = "active"
    conditions = {
      workflow_path = {
        include = [".github/workflows/auto-review.yml", ".github/workflows/proposal-judge.yml"]
        exclude = []
      }
    }
    rules = [
      {
        type       = "restrict_action_events"
        parameters = { allowed_events = ["pull_request_target"] }
      }
    ]
  })
}
