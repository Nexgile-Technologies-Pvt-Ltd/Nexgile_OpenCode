output "cleanup" {
  description = "What the clean-up workflow (.github/workflows/dr-cleanup.yml) needs: its role (the repository variable NEXGILE_DR_CLEANUP_ROLE_ARN), the GitHub environment it must run in, the region (DR_REGION) and the age past which a drill's copy is deleted (--max-age-hours)."
  value = {
    role_arn           = aws_iam_role.cleanup.arn
    github_environment = var.github_environment
    region             = local.region
    max_age_hours      = var.max_age_hours
  }
}
