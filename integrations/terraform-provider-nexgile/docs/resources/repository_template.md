---
page_title: "nexgile_repository_template Resource - nexgile"
subcategory: "Git"
description: |-
  Repositories from which new ones are made.
---

# nexgile_repository_template (Resource)

Repositories from which new ones are made.

What the files leave out is what the platform takes then. The token needs the scope `settings_git:write`.

## Example Usage

```terraform
data "nexgile_git_connection" "github" {
  label = "acme"
}

resource "nexgile_repository_template" "service" {
  installation_id = data.nexgile_git_connection.github.id
  full_name       = "acme/shop-demo"
  purpose         = "For every new service"
  usable_by       = "project_admins"
}
```

## Schema

### Required

- `full_name` (String) The name of the repository with its owner, such as `acme/template-service`. At most 512 characters.
- `installation_id` (String) The id of the Git connection. Such as `nexgile_git_connection.x.id`.
- `purpose` (String) What a repository from it is for. At most 500 characters.
- `usable_by` (String) Who may make a repository from it. One of `project_admins` or `org_admins`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `full_name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_repository_template.x "<full_name>"
```
