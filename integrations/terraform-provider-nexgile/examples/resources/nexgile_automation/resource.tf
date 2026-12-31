# The id of the project is the last part of its address.
resource "nexgile_automation" "monday" {
  project_id = "01a2ccd7-6142-7043-9c4e-0f6d4f0c7d10"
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
    prompt = "Read what came in the last week and write a summary."
  }
  restrictions = {
    max_cost_usd_per_run = 2
    max_runs_per_day     = 1
  }
}
