# The platform makes the key. Its public half is in the data source of the same name, under `about`.
resource "nexgile_signing_key" "agents" {
  account = {
    name  = "Acme agents"
    email = "agents@acme.test"
  }
}
