---
page_title: "nexgile_environment Data Source - nexgile"
subcategory: "Workspaces and automations"
description: |-
  What is made ready for the workspaces of a repository, as it is now.
---

# nexgile_environment (Data Source)

What is made ready for the workspaces of a repository, as it is now, whoever made it. The token needs the scope `settings_workspaces:read`.

## Example Usage

```terraform
data "nexgile_environment" "x" {
  id = "…"
}
```

## Schema

### Required

- `id` (String) The id at the platform.

### Read-Only

- `description` (String) What is made ready, as the text of the description. Left out: the file in the repository.
- `details` (Any) What the platform says besides, and nobody can set.
- `folder` (String) The folder of the repository that is described. Empty: its top.
- `name` (String) What people read as its name. Left out: the one of the repository.
- `repository_id` (String) The id of the repository.
- `resource_class` (String) How large the machine is.
- `time_zone` (String) The time zone whose night it is built in, such as `Europe/Zurich`.
