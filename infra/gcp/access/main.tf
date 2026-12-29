# Keyless access for OpenTofu in GitHub Actions: `plan` on pull requests, `apply`
# on main. A separate identity pool from the deploy one, so a pull request can
# never become the deploy account.
#
# `plan` is read-only. `apply` can widen itself up to a known ceiling, accepted by
# the owner: it can grant or revoke roles/run.developer for any principal, itself
# included, and can act as the two test accounts. It cannot grant other project
# roles, write identity pools, or change the two CI accounts.

locals {
  workflow = "${var.github_repository}/.github/workflows/tofu-gcp.yml@refs/heads/main"
  pool     = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.tofu.name}/attribute.tofu_role"

  # Read access both accounts need to refresh infra/gcp.
  read_roles = toset([
    "roles/iam.serviceAccountViewer",
    "roles/iam.workloadIdentityPoolViewer",
    "roles/serviceusage.serviceUsageConsumer",
    "roles/serviceusage.serviceUsageViewer",
  ])

  test_accounts = toset(["ec2-test-deploy", "ec2-test-run"])
}

resource "google_project_service" "ci" {
  for_each = toset([
    "cloudresourcemanager.googleapis.com",
    "serviceusage.googleapis.com",
  ])

  service            = each.value
  disable_on_destroy = false
}

resource "google_iam_workload_identity_pool" "tofu" {
  workload_identity_pool_id = "github-tofu"
}

resource "google_iam_workload_identity_pool_provider" "quilombo" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.tofu.workload_identity_pool_id
  workload_identity_pool_provider_id = "quilombo"

  attribute_mapping = {
    "google.subject"      = "assertion.sub"
    "attribute.tofu_role" = "assertion.event_name == 'push' && assertion.ref == 'refs/heads/main' && assertion.workflow_ref == '${local.workflow}' ? 'apply' : (assertion.event_name == 'pull_request' ? 'plan' : 'none')"
  }
  attribute_condition = "assertion.repository_owner_id=='${var.github_owner_id}' && assertion.repository_id=='${var.github_repository_id}'"

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account" "plan" {
  account_id   = "ec2-test-plan"
  display_name = "OpenTofu plan (read-only)"
}

resource "google_service_account" "apply" {
  account_id   = "ec2-test-apply"
  display_name = "OpenTofu apply (main only)"
}

resource "google_service_account_iam_member" "plan_from_pull_request" {
  service_account_id = google_service_account.plan.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "${local.pool}/plan"
}

resource "google_service_account_iam_member" "apply_from_main" {
  service_account_id = google_service_account.apply.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "${local.pool}/apply"
}

resource "google_project_iam_custom_role" "read_project_iam" {
  role_id     = "ec2TestReadProjectIam"
  title       = "EC-2 test: read the project IAM policy"
  permissions = ["resourcemanager.projects.get", "resourcemanager.projects.getIamPolicy"]
}

resource "google_project_iam_member" "plan_read" {
  for_each = local.read_roles

  project = var.project_id
  role    = each.value
  member  = google_service_account.plan.member
}

resource "google_project_iam_member" "apply_read" {
  for_each = local.read_roles

  project = var.project_id
  role    = each.value
  member  = google_service_account.apply.member
}

resource "google_project_iam_member" "plan_read_project_iam" {
  project = var.project_id
  role    = google_project_iam_custom_role.read_project_iam.name
  member  = google_service_account.plan.member
}

resource "google_project_iam_member" "apply_read_project_iam" {
  project = var.project_id
  role    = google_project_iam_custom_role.read_project_iam.name
  member  = google_service_account.apply.member
}

# Write access of `apply`.
resource "google_project_iam_member" "apply_services" {
  project = var.project_id
  role    = "roles/serviceusage.serviceUsageAdmin"
  member  = google_service_account.apply.member
}

resource "google_project_iam_member" "apply_grants_run_developer" {
  project = var.project_id
  role    = "roles/resourcemanager.projectIamAdmin"
  member  = google_service_account.apply.member

  condition {
    title      = "only-run-developer"
    expression = "api.getAttribute('iam.googleapis.com/modifiedGrantsByRole', []).hasOnly(['roles/run.developer'])"
  }
}

resource "google_service_account_iam_member" "apply_admins_test_accounts" {
  for_each = local.test_accounts

  service_account_id = "projects/${var.project_id}/serviceAccounts/${each.value}@${var.project_id}.iam.gserviceaccount.com"
  role               = "roles/iam.serviceAccountAdmin"
  member             = google_service_account.apply.member
}

# Budgets live on the billing account. Read only: changing the guardrail stays manual.
resource "google_billing_account_iam_member" "budget_read" {
  for_each = {
    plan  = google_service_account.plan.member
    apply = google_service_account.apply.member
  }

  billing_account_id = var.billing_account_id
  role               = "roles/billing.viewer"
  member             = each.value
}
