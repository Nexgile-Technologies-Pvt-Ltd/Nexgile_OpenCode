# What everybody together may spend, and what each team may.
resource "nexgile_budget" "all" {
  scope      = "organization"
  period     = "month"
  amount_usd = 2 * sum([for team in var.teams : team.budget_usd])
}

resource "nexgile_group_budget" "team" {
  for_each   = var.teams
  group_id   = nexgile_group.team[each.key].id
  share      = "shared"
  period     = "month"
  amount_usd = each.value.budget_usd
}

resource "nexgile_budget_raises" "this" {
  on         = true
  amount_usd = 20
}

resource "nexgile_agent_limits" "this" {
  request_usd  = 5
  runs_at_once = 10
}
