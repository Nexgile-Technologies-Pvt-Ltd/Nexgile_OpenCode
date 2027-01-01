# Commits carry the name of the person who asked for them.
resource "nexgile_git" "this" {
  commits = {
    identity = "person"
    required = true
  }
  approve_own = false
}
