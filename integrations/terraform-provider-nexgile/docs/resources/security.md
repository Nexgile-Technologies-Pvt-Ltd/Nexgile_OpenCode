---
page_title: "nexgile_security Resource - nexgile"
subcategory: "Rules"
description: |-
  How findings in the code are repaired by agents.
---

# nexgile_security (Resource)

How findings in the code are repaired by agents.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
resource "nexgile_security" "this" {
  accept_needs_admin = true
  tell_from          = "high"
  repairs_at_once    = 2
}
```

## Schema

### Optional

- `accept_needs_admin` (Boolean) Whether only owners and administrators say that a finding is accepted.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `repairs_at_once` (Number) How many pull requests of repairs may be open at once. From 1 to 20.
- `tell_from` (String) From which severity on they get a message for a new one. One of `critical`, `high`, `medium`, `low` or `nothing`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_security.x org
```
