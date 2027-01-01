# The page connects it; the file says how often it is read and who may read it.
resource "nexgile_knowledge_source" "handbook" {
  name               = "Handbook"
  sync_every_minutes = 240
  readers            = "everyone"
}
