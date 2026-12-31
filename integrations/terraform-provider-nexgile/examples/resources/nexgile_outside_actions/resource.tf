# What an agent may do in other systems, each time after a person said yes.
resource "nexgile_outside_actions" "this" {
  kinds = ["ticket_create", "ticket_comment"]
}
