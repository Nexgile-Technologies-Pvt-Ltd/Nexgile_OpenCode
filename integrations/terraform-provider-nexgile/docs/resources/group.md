---
page_title: "nexgile_group Resource - nexgile"
subcategory: "People"
description: |-
  Groups of people.
---

# nexgile_group (Resource)

Groups of people. A group that comes from the directory of the company is changed there.

What the files leave out is what the platform takes then. The token needs the scope `settings_people:write`.

## Example Usage

```terraform
data "nexgile_member" "mia" {
  email = "mia@acme.test"
}

resource "nexgile_group" "sales" {
  name        = "Sales"
  description = "Everybody who talks to customers"
  people      = [data.nexgile_member.mia.id]
}
```

## Schema

### Required

- `name` (String) The name. At most 100 characters.

### Optional

- `description` (String) What it is for, in a sentence. At most 500 characters. Left out: `""`.
- `people` (Set of String) The ids of the people in the group. Such as `nexgile_member.x.user_id`. At most 5,000. Left out: `[]`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_group.x "<name>"
```
