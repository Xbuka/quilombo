resource "google_service_account" "deploy" {
  account_id = "ec2-test-deploy"

  lifecycle {
    prevent_destroy = true
    ignore_changes  = [display_name, description]
  }
}

# Runtime identity of the service. It has no project role on purpose.
resource "google_service_account" "run" {
  account_id = "ec2-test-run"

  lifecycle {
    prevent_destroy = true
    ignore_changes  = [display_name, description]
  }
}

resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "github-ec2-test"

  lifecycle {
    prevent_destroy = true
    ignore_changes  = [display_name, description]
  }
}

resource "google_iam_workload_identity_pool_provider" "quilombo_main" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "quilombo-main"

  attribute_mapping = {
    "google.subject"          = "assertion.sub"
    "attribute.repository_id" = "assertion.repository_id"
    "attribute.ref"           = "assertion.ref"
  }
  attribute_condition = "assertion.repository_owner_id=='${var.github_owner_id}' && assertion.repository_id=='${var.github_repository_id}' && assertion.ref=='refs/heads/main'"

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }

  lifecycle {
    prevent_destroy = true
    ignore_changes  = [display_name, description]
  }
}

locals {
  github_principal = "principalSet://iam.googleapis.com/projects/${var.project_number}/locations/global/workloadIdentityPools/github-ec2-test/attribute.repository_id/${var.github_repository_id}"
}

resource "google_service_account_iam_member" "github_uses_deploy" {
  service_account_id = google_service_account.deploy.name
  role               = "roles/iam.workloadIdentityUser"
  member             = local.github_principal
}

resource "google_service_account_iam_member" "deploy_uses_run" {
  service_account_id = google_service_account.run.name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.deploy.member
}

# Project-wide until the first deploy creates the service; then narrow it to that
# service (google_cloud_run_v2_service_iam_member) in the same change.
resource "google_project_iam_member" "deploy_run_developer" {
  project = var.project_id
  role    = "roles/run.developer"
  member  = google_service_account.deploy.member
}
