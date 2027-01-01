# What a document with this label may be used for.
resource "nexgile_label" "internal" {
  name   = "Internal"
  origin = "own"
  rule   = "search_only"
  asks   = true
}
