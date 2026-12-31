---
page_title: "nexgile_environment Resource - nexgile"
subcategory: "Workspaces and automations"
description: |-
  What is made ready for the workspaces of a repository.
---

# nexgile_environment (Resource)

What is made ready for the workspaces of a repository.

What the files leave out is what the platform takes then. The token needs the scope `settings_workspaces:write`.

## Example Usage

```terraform
data "nexgile_repository" "shop" {
  full_name = "acme/shop-demo"
}

resource "nexgile_environment" "shop" {
  repository_id  = data.nexgile_repository.shop.id
  folder         = "backend"
  resource_class = "large"
  time_zone      = "Europe/Zurich"
}
```

## Schema

### Optional

- `description` (String) What is made ready, as the text of the description. Left out: the file in the repository. At most 65,536 characters.
- `folder` (String) The folder of the repository that is described. Empty: its top. At most 500 characters. Another one makes a new one and deletes the old one.
- `name` (String) What people read as its name. Left out: the one of the repository. At most 100 characters.
- `repository_id` (String) The id of the repository. Such as `data.nexgile_repository.x.id`. Another one makes a new one and deletes the old one.
- `resource_class` (String) How large the machine is. One of `small`, `medium` or `large`. Left out: `"medium"`.
- `time_zone` (String) The time zone whose night it is built in, such as `Europe/Zurich`. At most 64 characters. Left out: `"UTC"`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_environment.x "<id>"
```
