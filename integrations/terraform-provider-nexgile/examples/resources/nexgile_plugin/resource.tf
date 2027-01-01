# Everybody has it. The version that is read first is the one that is used; a later one waits for a person.
resource "nexgile_plugin" "house_style" {
  name     = "house-style"
  address  = "https://github.com/acme/plugins"
  path     = "house-style"
  standing = "everybody"
}

# Nobody uses it, whatever name its folder has.
resource "nexgile_plugin" "shady" {
  name     = "shady-plugin"
  standing = "forbidden"
}
