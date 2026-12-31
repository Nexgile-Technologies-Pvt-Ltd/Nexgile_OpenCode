---
page_title: "nexgile_secret Resource - nexgile"
subcategory: "Secrets"
description: |-
  Variables and secrets of all workspaces. Values can be written and never read.
---

# nexgile_secret (Resource)

Variables and secrets of all workspaces. Values can be written and never read.

What the files leave out is what the platform takes then. The token needs the scope `settings_secrets:write`.

## Example Usage

```terraform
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
```

## Schema

### Required

- `kind` (String) What it is: `env` is a variable of the workspaces, the others belong to a system. One of `env`, `git_token`, `provider_key`, `mcp_secret` or `webhook_secret`. Another one makes a new one and deletes the old one.
- `name` (String) The name of the variable, such as `NPM_TOKEN`. At most 100 characters. Another one makes a new one and deletes the old one.

### Optional

- `expires_at` (String) When workspaces stop getting it, such as `2027-06-30T00:00:00Z`.
- `for_builds` (Boolean) Whether the machines that build environments get it too. Only of `env`. Left out: `false`.
- `share_with_workspaces` (Boolean) Whether every workspace gets it. Left out: `false`.
- `value` (String, sensitive) The value. The state holds it; `value_wo` stands in no state.
- `value_wo` (String, write-only) As `value`, and it stands in no state and no plan. For Terraform and OpenTofu from 1.11 on. Raise `value_wo_version` to write it again.
- `value_wo_version` (Number) Any number. Another one writes `value_wo` again.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_secret.x "<name>"
```
