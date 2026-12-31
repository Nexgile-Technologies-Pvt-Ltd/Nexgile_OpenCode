---
page_title: "nexgile_signing_keys Data Source - nexgile"
subcategory: "Git"
description: |-
  The key that signs commits of agents, and the one that takes its place: all that there are.
---

# nexgile_signing_keys (Data Source)

The key that signs commits of agents, and the one that takes its place: all that there are, by their names. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_signing_keys" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `fingerprint`. A name that several have is left out.
