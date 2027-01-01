---
page_title: "nexgile_git_connection Data Source - nexgile"
subcategory: "Git"
description: |-
  Git servers that are connected with an access token or through a relay, as it is now.
---

# nexgile_git_connection (Data Source)

Git servers that are connected with an access token or through a relay, as it is now, whoever made it. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_git_connection" "x" {
  label = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `label`.
- `label` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `base_url` (String) The address of the server.
- `details` (Any) What the platform says besides, and nobody can set.
- `git_provider` (String) What kind of Git server it is.
- `through` (Object) The relay that reaches it, for a system inside a network.
  - `connection_id` (String) The id of the relay.
  - `source` (String) The word that the file of the relay has for the system.
