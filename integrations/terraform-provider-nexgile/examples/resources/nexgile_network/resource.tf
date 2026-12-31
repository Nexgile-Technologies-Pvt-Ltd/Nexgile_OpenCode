resource "nexgile_network" "this" {
  allowed_hosts = ["packages.example.com", "*.example.org"]
}
