# Provider-neutral part of the ci-access module: the GitHub Actions OpenID
# Connect claims the deploy role trusts. No long-lived cloud key is ever stored
# in GitHub. Every provider implementation keeps this file byte for byte.

locals {
  oidc_issuer = "https://token.actions.githubusercontent.com"
  # The `sub` claim of a job that runs in a GitHub environment; the trust
  # policy matches it exactly (no wildcard), so only that environment's jobs
  # of this repository can assume the role.
  oidc_subject = "repo:${var.repository}:environment:${var.github_environment}"
  # OPS-10: the launch-status role. The weekly Launch check workflow
  # (.github/workflows/launch-check.yml) runs in the GitHub environment
  # `<env>-launch-status` (no reviewers, main only), so it never gets the
  # deploy role, and the deploy jobs never get this one. The role may only
  # start the platform-api one-off task `bun scripts/launch-status.ts` of the
  # current image and read that task's output.
  launch_status_oidc_subject = "repo:${var.repository}:environment:${var.github_environment}-launch-status"
  # OPS-06: the DR drill role. The weekly DR drill workflow
  # (.github/workflows/dr-drill.yml) runs in the GitHub environment
  # `<env>-dr-drill`, so neither the deploy jobs nor the launch check get it.
  # It may only start the drill's scheduled-job and read its log; the drill
  # task's own identity restores and deletes the copy.
  dr_drill              = length(var.dr_drill_permissions) > 0
  dr_drill_oidc_subject = "repo:${var.repository}:environment:${var.github_environment}-dr-drill"
  # OPS-03: the drift role. The nightly drift workflow
  # (.github/workflows/cloud-drift.yml) runs `tofu plan` in the GitHub
  # environment `<env>-drift` (no reviewers, main only), so neither the deploy
  # jobs nor any other workflow get it. It may read the environment's resources
  # as a plan's refresh does, and none of their data (no object, secret value,
  # log or queue message).
  drift_oidc_subject = "repo:${var.repository}:environment:${var.github_environment}-drift"

  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = "ci-access"
  })
}
