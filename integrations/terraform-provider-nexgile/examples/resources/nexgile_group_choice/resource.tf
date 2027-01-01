data "nexgile_member" "mia" {
  email = "mia@acme.test"
}

resource "nexgile_group" "team" {
  for_each = toset(["Sales", "Support"])
  name     = each.key
  people   = [data.nexgile_member.mia.id]
}

resource "nexgile_group_budget" "team" {
  for_each   = nexgile_group.team
  group_id   = each.value.id
  share      = "shared"
  period     = "month"
  amount_usd = 600
}

# Somebody who is in two groups with a budget: from which of the two their work is paid.
resource "nexgile_group_choice" "mia" {
  id       = data.nexgile_member.mia.id
  group_id = nexgile_group_budget.team["Support"].group_id
}
