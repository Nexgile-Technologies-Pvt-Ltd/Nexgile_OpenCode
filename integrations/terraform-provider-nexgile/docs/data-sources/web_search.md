---
page_title: "nexgile_web_search Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether agents search the web while they write specifications, as it is now.
---

# nexgile_web_search (Data Source)

Whether agents search the web while they write specifications, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_web_search" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `enabled` (Boolean) Whether agents search the web while they write specifications.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
