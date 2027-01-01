data "nexgile_member" "mia" {
  email = "mia@acme.test"
}

resource "nexgile_group" "sales" {
  name        = "Sales"
  description = "Everybody who talks to customers"
  people      = [data.nexgile_member.mia.id]
}
