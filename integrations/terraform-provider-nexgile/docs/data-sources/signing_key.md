---
page_title: "nexgile_signing_key Data Source - nexgile"
subcategory: "Git"
description: |-
  The key that signs commits of agents, and the one that takes its place, as it is now.
---

# nexgile_signing_key (Data Source)

The key that signs commits of agents, and the one that takes its place, as it is now, whoever made it. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_signing_key" "x" {
  fingerprint = "…"
}
```

## Schema

### Optional

- `fingerprint` (String) Which one it is, by its name. Give it or `id`.
- `id` (String) The id at the platform. Give it or `fingerprint`.

### Read-Only

- `account` (Object) The account at the Git server that the commits belong to.
  - `name` (String) Its name.
  - `email` (String) Its address, as the Git server knows it.
- `details` (Any) What the platform says besides, and nobody can set.
