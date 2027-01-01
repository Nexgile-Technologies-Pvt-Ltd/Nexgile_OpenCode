resource "nexgile_git_connection" "gitlab" {
  git_provider = "gitlab"
  base_url     = "https://gitlab.example.com"
  label        = "Our GitLab"

  access = {
    token = var.gitlab_token
  }
}
