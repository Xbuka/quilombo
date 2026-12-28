output "repository_urls" {
  description = "HTTPS URLs for all managed Boiuna repositories."
  value       = { for k, repo in github_repository.boiuna : k => repo.http_clone_url }
}

output "ruleset_ids" {
  description = "Main branch ruleset IDs per repository."
  value       = { for k, rs in github_repository_ruleset.main : k => rs.ruleset_id }
}
