---
page_title: "nexgile_recordings Data Source - nexgile"
subcategory: "Rules"
description: |-
  Whether recordings are kept after they became text, as it is now.
---

# nexgile_recordings (Data Source)

Whether recordings are kept after they became text, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_recordings" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `enabled` (Boolean) Whether recordings are kept after they became text.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
