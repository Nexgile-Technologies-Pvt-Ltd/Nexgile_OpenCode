---
page_title: "nexgile_person_source Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether agents use a system with the account of each person.
---

# nexgile_person_source (Resource)

Whether agents use a system with the account of each person. Such a system stands here as soon as a workspace has it.

The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
resource "nexgile_person_source" "tickets" {
  name       = "Tickets"
  mode       = "own"
  unattended = false
}
```

## Schema

### Optional

- `client` (Object, sensitive) The application with which people sign in, for a system that needs one. The state holds it; `client_wo` stands in no state.
  - `id` (String, needed) Its id. At most 500 characters.
  - `secret` (String) Its secret. At most 2,000 characters.
- `client_wo` (Object, write-only) As `client`, and it stands in no state and no plan. For Terraform and OpenTofu from 1.11 on. Raise `client_wo_version` to write it again.
- `client_wo_version` (Number) Any number. Another one writes `client_wo` again.
- `id` (String) The id at the platform. Give it or `name`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `mode` (String) Whether everybody works with an own account only, or the one of the workspace does too. One of `own` or `both`.
- `name` (String) Which one it is, by its name. Give it or `id`.
- `unattended` (Boolean) Whether work that nobody waits for, such as a schedule, goes out with the account of its owner.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_person_source.x "<name>"
```
