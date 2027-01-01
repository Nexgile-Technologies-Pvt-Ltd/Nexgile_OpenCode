data "nexgile_git_connection" "github" {
  label = "acme"
}

resource "nexgile_repository_template" "service" {
  installation_id = data.nexgile_git_connection.github.id
  full_name       = "acme/shop-demo"
  purpose         = "For every new service"
  usable_by       = "project_admins"
}
