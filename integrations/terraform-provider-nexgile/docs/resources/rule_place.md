---
page_title: "nexgile_rule_place Resource - nexgile"
subcategory: "Rules"
description: |-
  Where such a set holds: a repository, a group, a workspace and others.
---

# nexgile_rule_place (Resource)

Where such a set holds: a repository, a group, a workspace and others. A place does not change: take the set away there and give it to another place.

What the files leave out is what the platform takes then. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
data "nexgile_repository" "shop" {
  full_name = "acme/shop-demo"
}

resource "nexgile_rule_set" "careful" {
  name = "Careful"
  rules = {
    mode = "ask"
  }
}

resource "nexgile_rule_place" "shop" {
  set_id   = nexgile_rule_set.careful.id
  place    = "repository"
  place_id = data.nexgile_repository.shop.id
}
```

## Schema

### Required

- `place` (String) What kind of place it is. One of `repository`, `group`, `directory`, `workspace`, `task`, `automation` or `door`. Another one makes a new one and deletes the old one.
- `place_id` (String) The id of the place. Of a door its name, such as `chat`. At most 100 characters. Another one makes a new one and deletes the old one.
- `set_id` (String) The id of the set of rules. Such as `nexgile_rule_set.x.id`. Another one makes a new one and deletes the old one.

### Optional

- `workspace_id` (String) The id of the workspace, for a place inside one. Another one makes a new one and deletes the old one.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_rule_place.x "<id>"
```
