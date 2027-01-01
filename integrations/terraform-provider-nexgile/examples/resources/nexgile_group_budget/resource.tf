resource "nexgile_group" "sales" {
  name = "Sales"
}

resource "nexgile_group_budget" "sales" {
  group_id   = nexgile_group.sales.id
  share      = "shared"
  period     = "month"
  amount_usd = 600
}
