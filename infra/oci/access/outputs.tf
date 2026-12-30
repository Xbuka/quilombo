# Value of the GitHub secret OCI_CI_CLIENT. Pipe it, never print it:
# tofu output -raw ci_oauth_client | gh secret set OCI_CI_CLIENT -R <owner>/<repo>
output "ci_oauth_client" {
  value     = "${oci_identity_domains_app.ci.name}:${oci_identity_domains_app.ci.client_secret}"
  sensitive = true
}
