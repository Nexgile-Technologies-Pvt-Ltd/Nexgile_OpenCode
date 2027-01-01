# Who may start an agent from a ticket.
resource "nexgile_ticket_start" "shop" {
  name  = "Shop tickets"
  roles = ["owner", "admin"]
}
