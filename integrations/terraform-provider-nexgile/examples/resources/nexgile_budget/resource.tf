resource "nexgile_budget" "all" {
  scope        = "organization"
  period       = "week"
  amount_usd   = 2000
  warn_percent = 75
}

data "nexgile_member" "mia" {
  email = "mia@acme.test"
}

resource "nexgile_budget" "mia" {
  scope      = "person"
  user_id    = data.nexgile_member.mia.id
  period     = "month"
  amount_usd = 150
}
