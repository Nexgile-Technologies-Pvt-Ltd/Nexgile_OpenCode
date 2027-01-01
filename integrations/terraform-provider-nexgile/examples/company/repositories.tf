data "nexgile_repository" "all" {
  for_each  = var.repositories
  full_name = each.key
}

resource "nexgile_environment" "repository" {
  for_each       = var.repositories
  repository_id  = data.nexgile_repository.all[each.key].id
  folder         = ""
  resource_class = "medium"
  time_zone      = "Europe/Zurich"
}

# The agents read every change, and say what is not right.
resource "nexgile_review" "repository" {
  for_each      = var.repositories
  repository    = each.key
  is_on         = true
  strictness    = each.value.rules == "Careful" ? "must" : "should"
  limit_day_usd = 20
}

resource "nexgile_secret" "npm" {
  name                  = "NPM_TOKEN"
  kind                  = "env"
  share_with_workspaces = true
  value_wo              = var.npm_token
  value_wo_version      = var.npm_token_version
}

resource "nexgile_automation" "weekly" {
  project_id = var.project
  name       = "What came in the week"

  triggers = [
    {
      type     = "schedule"
      cron     = "0 7 * * 1"
      timezone = "Europe/Zurich"
    },
  ]
  action = {
    type   = "cloud_task"
    prompt = <<-EOT
      Read what came in the last week, and write a summary of one page:
      what is new, what waits for somebody, and what is late.
    EOT
  }
  restrictions = {
    max_cost_usd_per_run = 2
    max_runs_per_day     = 1
  }
}
