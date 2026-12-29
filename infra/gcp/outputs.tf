output "workload_identity_provider" {
  description = "Value for google-github-actions/auth in the 22b deploy workflow."
  value       = google_iam_workload_identity_pool_provider.quilombo_main.name
}

output "deploy_service_account" {
  value = google_service_account.deploy.email
}

output "run_service_account" {
  value = google_service_account.run.email
}
