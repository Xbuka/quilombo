# Settings the integrations/github provider does not cover (no resource or argument in
# 6.13.0), declared against the REST API. Destroy is a GET on purpose: the default
# DELETE on /repos/{owner}/{repo} would delete the repository itself.

# The token comes from REST_API_BEARER, never from a file or a variable.
provider "restapi" {
  uri            = "https://api.github.com"
  destroy_method = "GET"
  headers = {
    Accept                 = "application/vnd.github+json"
    "X-GitHub-Api-Version" = "2022-11-28"
  }
}

# Who must approve workflow runs from fork pull requests.
resource "restapi_object" "fork_pr_approval" {
  for_each = var.repos

  object_id      = github_repository.boiuna[each.key].name
  path           = "/repos/${var.github_org}/${each.key}/actions/permissions/fork-pr-contributor-approval"
  create_path    = "/repos/${var.github_org}/${each.key}/actions/permissions/fork-pr-contributor-approval"
  read_path      = "/repos/${var.github_org}/${each.key}/actions/permissions/fork-pr-contributor-approval"
  update_path    = "/repos/${var.github_org}/${each.key}/actions/permissions/fork-pr-contributor-approval"
  destroy_path   = "/repos/${var.github_org}/${each.key}/actions/permissions/fork-pr-contributor-approval"
  create_method  = "PUT"
  update_method  = "PUT"
  destroy_method = "GET"
  data           = jsonencode({ approval_policy = "all_external_contributors" })

  lifecycle {
    prevent_destroy = true
  }
}

# Who may open pull requests. The API answers with the whole repository, so every
# other field is ignored and only this one is compared with the live value. A field
# GitHub adds later shows up as a harmless update until it is listed in the file.
resource "restapi_object" "pull_request_creation" {
  for_each = var.repos

  object_id         = github_repository.boiuna[each.key].name
  path              = "/repos/${var.github_org}"
  create_path       = "/repos/${var.github_org}/{id}"
  create_method     = "PATCH"
  update_method     = "PATCH"
  destroy_method    = "GET"
  data              = jsonencode({ pull_request_creation_policy = "collaborators_only" })
  ignore_changes_to = jsondecode(file("${path.module}/repository_read_fields.json"))

  lifecycle {
    prevent_destroy = true
  }
}
