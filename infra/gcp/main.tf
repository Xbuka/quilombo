# Google Cloud adapter resources for the EC-2 test (ADR-010). Everything that names
# Google Cloud stays in this folder. The project itself is not managed, and every
# IAM resource is additive (`*_iam_member`), so other grants in it are left alone.

locals {
  services = toset([
    "billingbudgets.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "run.googleapis.com",
    "sts.googleapis.com",
  ])
}

resource "google_project_service" "ec2_test" {
  for_each = local.services

  service            = each.value
  disable_on_destroy = false
}
