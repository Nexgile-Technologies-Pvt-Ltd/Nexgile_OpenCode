resource "nexgile_agent_limits" "this" {
  request_usd  = 5
  runs_day_usd = 100
  runs_at_once = 10
}
