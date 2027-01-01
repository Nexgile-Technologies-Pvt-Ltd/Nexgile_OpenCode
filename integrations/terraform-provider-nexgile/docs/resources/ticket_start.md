---
page_title: "nexgile_ticket_start Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether a ticket starts a thread, for whom and in which repository.
---

# nexgile_ticket_start (Resource)

Whether a ticket starts a thread, for whom and in which repository. Every connected tracker of a project has these settings from the start.

The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
# Who may start an agent from a ticket.
resource "nexgile_ticket_start" "shop" {
  name  = "Shop tickets"
  roles = ["owner", "admin"]
}
```

## Schema

### Optional

- `assigned` (Boolean) Whether a ticket that is given to the agent starts a thread.
- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `repository_id`.
- `id` (String) The id at the platform. Give it or `name`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `mentioned` (Boolean) Whether a comment that names the agent starts a thread.
- `name` (String) Which one it is, by its name. Give it or `id`.
- `people` (Set of String) The ids of the people who may start one besides. Such as `nexgile_member.x.user_id`. At most 50.
- `repository_id` (String) The id of the repository that the thread works in. Such as `data.nexgile_repository.x.id`.
- `roles` (Set of String) The roles whose people may start one. Possible: `owner`, `admin` and `editor`. At most 3.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_ticket_start.x "<name>"
```
