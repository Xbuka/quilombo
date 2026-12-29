# Adopts what was first created by hand. Delete this file after the first apply.

import {
  for_each = local.services
  to       = google_project_service.ec2_test[each.key]
  id       = "${var.project_id}/${each.key}"
}

import {
  to = google_service_account.deploy
  id = "projects/${var.project_id}/serviceAccounts/ec2-test-deploy@${var.project_id}.iam.gserviceaccount.com"
}

import {
  to = google_service_account.run
  id = "projects/${var.project_id}/serviceAccounts/ec2-test-run@${var.project_id}.iam.gserviceaccount.com"
}

import {
  to = google_iam_workload_identity_pool.github
  id = "projects/${var.project_id}/locations/global/workloadIdentityPools/github-ec2-test"
}

import {
  to = google_iam_workload_identity_pool_provider.quilombo_main
  id = "projects/${var.project_id}/locations/global/workloadIdentityPools/github-ec2-test/providers/quilombo-main"
}

import {
  to = google_service_account_iam_member.github_uses_deploy
  id = "projects/${var.project_id}/serviceAccounts/ec2-test-deploy@${var.project_id}.iam.gserviceaccount.com roles/iam.workloadIdentityUser ${local.github_principal}"
}

import {
  to = google_service_account_iam_member.deploy_uses_run
  id = "projects/${var.project_id}/serviceAccounts/ec2-test-run@${var.project_id}.iam.gserviceaccount.com roles/iam.serviceAccountUser serviceAccount:ec2-test-deploy@${var.project_id}.iam.gserviceaccount.com"
}

import {
  to = google_project_iam_member.deploy_run_developer
  id = "${var.project_id} roles/run.developer serviceAccount:ec2-test-deploy@${var.project_id}.iam.gserviceaccount.com"
}

import {
  to = google_billing_budget.ec2_test
  id = "billingAccounts/${var.billing_account_id}/budgets/${var.budget_id}"
}
