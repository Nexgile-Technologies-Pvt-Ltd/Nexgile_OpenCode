resource "nexgile_member" "all" {
  for_each   = var.people
  email      = each.key
  role       = each.value.role
  ends_on    = each.value.until
  send_email = false
}

# Whoever is invited has no id until they accept: `compact` leaves them out, and the next run puts them into their teams.
resource "nexgile_group" "team" {
  for_each    = var.teams
  name        = each.key
  description = each.value.about
  people      = compact([for email, person in var.people : nexgile_member.all[email].user_id if contains(person.teams, each.key)])
}

resource "nexgile_role" "log_reader" {
  name        = "Reads the log"
  description = "Sees the log and what was spent, and changes nothing"
  made_from   = "viewer"
  rights      = ["audit.read", "usage.read"]
}

resource "nexgile_group" "council" {
  name        = "Works council"
  description = "Sees what is logged about people"
}

resource "nexgile_role_holder" "council" {
  role_id   = nexgile_role.log_reader.id
  holder    = "group"
  holder_id = nexgile_group.council.id
}

resource "nexgile_guests" "this" {
  enabled         = true
  allowed_domains = ["partner.example.com"]
}
