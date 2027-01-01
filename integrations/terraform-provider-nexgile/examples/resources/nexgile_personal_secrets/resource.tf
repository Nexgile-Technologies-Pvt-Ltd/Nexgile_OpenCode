# People may keep passwords of their own under these names, and the value of the organisation counts where both have one
resource "nexgile_personal_secrets" "this" {
  allowed = true
  names   = ["DEV_*", "MY_*"]
  wins    = "organization"
}
