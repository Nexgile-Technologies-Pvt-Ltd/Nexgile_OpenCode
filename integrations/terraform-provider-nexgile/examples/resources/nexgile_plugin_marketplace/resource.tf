# Its plugins come onto the list and wait for a person. `standing = "allowed"` comes with a later run, once they were read.
resource "nexgile_plugin_marketplace" "ours" {
  address = "https://github.com/acme/marketplace"
}

resource "nexgile_plugin_marketplace" "foreign" {
  address  = "https://github.com/fabrikam/marketplace"
  standing = "forbidden"
}
