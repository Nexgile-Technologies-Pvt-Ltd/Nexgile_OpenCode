---
page_title: "nexgile_secret Data Source - nexgile"
subcategory: "Secrets"
description: |-
  Variables and secrets of all workspaces. Values can be written and never read, as it is now.
---

# nexgile_secret (Data Source)

Variables and secrets of all workspaces. Values can be written and never read, as it is now, whoever made it. The token needs the scope `settings_secrets:read`.

## Example Usage

```terraform
data "nexgile_secret" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `expires_at` (String) When workspaces stop getting it, such as `2027-06-30T00:00:00Z`.
- `for_builds` (Boolean) Whether the machines that build environments get it too. Only of `env`.
- `kind` (String) What it is: `env` is a variable of the workspaces, the others belong to a system.
- `share_with_workspaces` (Boolean) Whether every workspace gets it.
