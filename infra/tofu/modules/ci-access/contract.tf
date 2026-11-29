# Provider-neutral part of the ci-access module: the GitHub Actions OpenID
# Connect claims the deploy role trusts. No long-lived cloud key is ever stored
# in GitHub. Every provider implementation keeps this file byte for byte.

locals {
  oidc_issuer = "https://token.actions.githubusercontent.com"
  # The `sub` claim of a job that runs in a GitHub environment; the trust
  # policy matches it exactly (no wildcard), so only that environment's jobs
  # of this repository can assume the role.
  oidc_subject = "repo:${var.repository}:environment:${var.github_environment}"

  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = "ci-access"
  })
}
