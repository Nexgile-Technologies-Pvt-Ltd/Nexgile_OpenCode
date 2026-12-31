---
page_title: "nexgile_publish_target Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Places outside where specifications are published, as it is now.
---

# nexgile_publish_target (Data Source)

Places outside where specifications are published, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_publish_target" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `address` (String) Its address.
- `client_id` (String) The id of the application there.
- `credential_expires_at` (String) When the credential ends, so that people are told before.
- `details` (Any) What the platform says besides, and nobody can set.
- `kind` (String) Which system it is.
- `place` (String) The space or the folder, by its address there.
- `tenant` (String) The tenant of the organisation there.
- `through` (Object) The relay that reaches it, for a system inside a network.
  - `connection_id` (String) The id of the relay.
  - `source` (String) The word that the file of the relay has for the system.
