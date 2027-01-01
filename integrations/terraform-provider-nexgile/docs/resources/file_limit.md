---
page_title: "nexgile_file_limit Resource - nexgile"
subcategory: "Network"
description: |-
  The largest file that a person may put into a workspace, in MB.
---

# nexgile_file_limit (Resource)

The largest file that a person may put into a workspace, in MB.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_network:write`.

## Example Usage

```terraform
resource "nexgile_file_limit" "this" {
  mb = 500
}
```

## Schema

### Optional

- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `mb`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `mb` (Number) The largest file in MB, for everybody in the organisation. Empty: the most that the platform takes. At least 1.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_file_limit.x org
```
