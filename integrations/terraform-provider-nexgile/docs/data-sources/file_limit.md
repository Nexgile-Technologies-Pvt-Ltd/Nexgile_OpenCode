---
page_title: "nexgile_file_limit Data Source - nexgile"
subcategory: "Network"
description: |-
  The largest file that a person may put into a workspace, in MB, as it is now.
---

# nexgile_file_limit (Data Source)

The largest file that a person may put into a workspace, in MB, as it is now, whoever made it. The token needs the scope `settings_network:read`.

## Example Usage

```terraform
data "nexgile_file_limit" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `mb` (Number) The largest file in MB, for everybody in the organisation. Empty: the most that the platform takes.
- `organization_id` (String) The id of the organisation.
