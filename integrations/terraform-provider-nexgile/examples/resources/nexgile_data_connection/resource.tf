data "nexgile_member" "mia" {
  email = "mia@acme.test"
}

resource "nexgile_data_connection" "sales" {
  name   = "Sales"
  about  = "The orders of the shop"
  system = "postgresql"
  way    = "password"

  settings = {
    host     = "db.example.com"
    database = "sales"
    user     = "reader"
  }
  secret = {
    password = var.sales_password
  }

  audience = "people"
  people   = [data.nexgile_member.mia.id]
}
