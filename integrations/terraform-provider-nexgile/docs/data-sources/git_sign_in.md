---
page_title: "nexgile_git_sign_in Data Source - nexgile"
subcategory: "Git"
description: |-
  The apps with which people sign in to a Git server of their own, as it is now.
---

# nexgile_git_sign_in (Data Source)

The apps with which people sign in to a Git server of their own, as it is now, whoever made it. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_git_sign_in" "x" {
  base_url = "…"
}
```

## Schema

### Optional

- `base_url` (String) Which one it is, by its name. Give it or `id`.
- `id` (String) The id at the platform. Give it or `base_url`.

### Read-Only

- `client_id` (String) The id of the application at the server.
- `details` (Any) What the platform says besides, and nobody can set.
- `tenant` (String) The tenant in Microsoft Entra, for Azure DevOps.
