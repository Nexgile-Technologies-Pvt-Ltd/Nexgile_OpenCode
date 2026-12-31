resource "nexgile_secret" "npm" {
  name                  = "NPM_TOKEN"
  kind                  = "env"
  share_with_workspaces = true
  value                 = var.npm_token
}

# With `value_wo` the secret stands in no state and in no plan. Raise the version to write it again.
resource "nexgile_secret" "sentry" {
  name             = "SENTRY_TOKEN"
  kind             = "env"
  value_wo         = var.sentry_token
  value_wo_version = 1
}
