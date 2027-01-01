---
page_title: "nexgile_network_system Resource - nexgile"
subcategory: "Network"
description: |-
  For whom a system behind a relay is open.
---

# nexgile_network_system (Resource)

For whom a system behind a relay is open. The systems are written in the file of the relay.

The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_network:write`.

## Example Usage

```terraform
data "nexgile_repository" "shop" {
  full_name = "acme/shop-demo"
}

# A relay in your network has brought it: the file says who may use it.
resource "nexgile_network_system" "orders" {
  name           = "Orders database"
  open_for       = "some"
  repository_ids = [data.nexgile_repository.shop.id]
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `name` (String) Which one it is, by its name. Give it or `id`.
- `open_for` (String) For whom the system behind the relay is open. One of `nobody`, `all` or `some`.
- `repository_ids` (Set of String) With `some`: the ids of the repositories. Such as `data.nexgile_repository.x.id`. At most 200.
- `rule_set_ids` (Set of String) With `some`: the ids of the sets of rules that a workspace or one of its repositories has. Such as `nexgile_rule_set.x.id`. At most 200.
- `workspace_ids` (Set of String) With `some`: the ids of the workspaces. At most 200.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_network_system.x "<name>"
```
