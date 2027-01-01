---
page_title: "nexgile_machine_pool Resource - nexgile"
subcategory: "Workspaces and automations"
description: |-
  Who may use which of the organisation’s own machines.
---

# nexgile_machine_pool (Resource)

Who may use which of the organisation’s own machines.

What the files leave out is what the platform takes then. The token needs the scope `settings_workspaces:write`.

## Example Usage

```terraform
data "nexgile_repository" "shop" {
  full_name = "acme/shop-demo"
}

resource "nexgile_machine_pool" "office" {
  name           = "Machines in the office"
  used_by        = "listed"
  repository_ids = [data.nexgile_repository.shop.id]
  when_full      = "cloud"
}
```

## Schema

### Required

- `name` (String) What people read as its name. At most 100 characters.
- `used_by` (String) Whether people ask for it, a list may use it, or everybody. One of `asked`, `listed` or `all`.

### Optional

- `accepted` (Boolean) That you know that workspaces which are there already are concerned.
- `only_here` (Boolean) Whether work that may use it runs nowhere else. Left out: `false`.
- `repository_ids` (Set of String) With `listed`: the ids of the repositories. Such as `data.nexgile_repository.x.id`. At most 500. Left out: `[]`.
- `user_ids` (Set of String) With `listed`: the ids of the people. Such as `nexgile_member.x.user_id`. At most 500. Left out: `[]`.
- `when_full` (String) Whether work waits when it is full, or runs in the cloud. One of `wait` or `cloud`. Left out: `"wait"`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_machine_pool.x "<name>"
```
