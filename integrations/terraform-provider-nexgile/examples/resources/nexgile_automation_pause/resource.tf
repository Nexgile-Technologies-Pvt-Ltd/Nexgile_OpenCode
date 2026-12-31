# `true` stops every automation of the organisation, until it is `false` again.
resource "nexgile_automation_pause" "this" {
  is_paused = false
}
