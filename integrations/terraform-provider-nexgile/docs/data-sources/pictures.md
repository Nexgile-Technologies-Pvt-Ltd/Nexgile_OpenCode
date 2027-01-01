---
page_title: "nexgile_pictures Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether pictures in documents are described for the search, as it is now.
---

# nexgile_pictures (Data Source)

Whether pictures in documents are described for the search, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_pictures" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `enabled` (Boolean) Whether pictures in documents are described for the search.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
