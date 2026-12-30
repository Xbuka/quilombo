# Turns on plan and apply of infra/oci (reusable-tofu.yml).
resource "github_actions_variable" "tofu_oci_enabled" {
  repository    = github_repository.boiuna["quilombo"].name
  variable_name = "TOFU_OCI_ENABLED"
  value         = "true"
}
