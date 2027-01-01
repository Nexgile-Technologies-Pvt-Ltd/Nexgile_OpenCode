resource "nexgile_role" "log_reader" {
  name        = "Reads the log"
  description = "For the works council"
  made_from   = "viewer"
  rights      = ["audit.read", "usage.read"]
}
