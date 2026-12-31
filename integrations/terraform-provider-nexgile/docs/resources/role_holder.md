---
page_title: "nexgile_role_holder Resource - nexgile"
subcategory: "People"
description: |-
  Who has such a role: a person, a group, a group of the directory or a service token.
---

# nexgile_role_holder (Resource)

Who has such a role: a person, a group, a group of the directory or a service token. Who has it does not change: take it away and give it to somebody else.

What the files leave out is what the platform takes then. The token needs the scope `settings_people:write`.

## Example Usage

```terraform
resource "nexgile_role" "log_reader" {
  name      = "Reads the log"
  made_from = "viewer"
  rights    = ["audit.read"]
}

resource "nexgile_group" "council" {
  name = "Works council"
}

resource "nexgile_role_holder" "council" {
  role_id   = nexgile_role.log_reader.id
  holder    = "group"
  holder_id = nexgile_group.council.id
}
```

## Schema

### Required

- `holder` (String) What has the role. One of `person`, `group`, `directory` or `token`. Another one makes a new one and deletes the old one.
- `holder_id` (String) The id of the person, the group, the group of the directory or the service token. Another one makes a new one and deletes the old one.
- `role_id` (String) The id of the own role. Such as `nexgile_role.x.id`. Another one makes a new one and deletes the old one.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_role_holder.x "<id>"
```
