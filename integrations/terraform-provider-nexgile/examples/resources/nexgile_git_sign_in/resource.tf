resource "nexgile_git_connection" "gitlab" {
  git_provider = "gitlab"
  base_url     = "https://gitlab.example.com"
  label        = "Our GitLab"

  access = {
    token = var.gitlab_token
  }
}

# The application of the server with which each person signs in there.
resource "nexgile_git_sign_in" "gitlab" {
  base_url      = nexgile_git_connection.gitlab.base_url
  client_id     = "an-application"
  client_secret = var.gitlab_client_secret
}
