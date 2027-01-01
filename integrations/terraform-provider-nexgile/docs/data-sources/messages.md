---
page_title: "nexgile_messages Data Source - nexgile"
subcategory: "Organisation"
description: |-
  Which messages go to the devices of people, as it is now.
---

# nexgile_messages (Data Source)

Which messages go to the devices of people, as it is now, whoever made it. The token needs the scope `settings_general:read`.

## Example Usage

```terraform
data "nexgile_messages" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
- `shows` (String) What a message on a device says: `line`, what people chose, or `waits`, only that something waits.
