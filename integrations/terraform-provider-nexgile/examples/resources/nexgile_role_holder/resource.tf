resource "nexgile_role" "log_reader" {
  name      = "Reads the log"
  made_from = "viewer"
  rights    = ["audit.read"]
}

resource "nexgile_group" "council" {
  name = "Works council"
}

resource "nexgile_role_holder" "council" {
  role_id   = nexgile_role.log_reader.id
  holder    = "group"
  holder_id = nexgile_group.council.id
}
