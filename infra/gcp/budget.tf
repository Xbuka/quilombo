# Warns only; it does not stop spending. Free-tier credit is the only credit
# subtracted, so usage paid by promotional credit still counts.
resource "google_billing_budget" "ec2_test" {
  provider = google.budget

  billing_account = var.billing_account_id
  display_name    = "EC-2 Cloud Run test"

  budget_filter {
    projects               = ["projects/${var.project_number}"]
    labels                 = { "ec2-test" = "true" }
    credit_types_treatment = "INCLUDE_SPECIFIED_CREDITS"
    credit_types           = ["FREE_TIER"]
  }

  amount {
    specified_amount {
      currency_code = "BRL"
      units         = "5"
    }
  }

  threshold_rules {
    threshold_percent = 0.5
  }

  threshold_rules {
    threshold_percent = 0.9
  }

  threshold_rules {
    threshold_percent = 1.0
  }

  lifecycle {
    prevent_destroy = true
  }
}
