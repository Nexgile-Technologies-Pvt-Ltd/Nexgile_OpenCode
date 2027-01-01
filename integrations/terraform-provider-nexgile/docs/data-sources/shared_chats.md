---
page_title: "nexgile_shared_chats Data Source - nexgile"
subcategory: "Network"
description: |-
  How far people may share a single chat with others of the organisation: to read, to write in, or not at all, as it is now.
---

# nexgile_shared_chats (Data Source)

How far people may share a single chat with others of the organisation: to read, to write in, or not at all, as it is now, whoever made it. The token needs the scope `settings_network:read`.

## Example Usage

```terraform
data "nexgile_shared_chats" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `most` (String) What a chat can be shared for at most: `nobody` (not at all), `read` or `write`.
- `organization_id` (String) The id of the organisation.
