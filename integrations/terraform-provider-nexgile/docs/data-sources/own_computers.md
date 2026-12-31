---
page_title: "nexgile_own_computers Data Source - nexgile"
subcategory: "Network"
description: |-
  How far people may let their own chats in the cloud use folders of their computers: to read, to write in, to run commands, or not at all, as it is now.
---

# nexgile_own_computers (Data Source)

How far people may let their own chats in the cloud use folders of their computers: to read, to write in, to run commands, or not at all, as it is now, whoever made it. The token needs the scope `settings_network:read`.

## Example Usage

```terraform
data "nexgile_own_computers" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
- `reach` (String) What the chats of a person may do in the folders of their own computer that they picked, at most: `off` (nothing), `read`, `write` (also change files) or `commands` (also run commands).
