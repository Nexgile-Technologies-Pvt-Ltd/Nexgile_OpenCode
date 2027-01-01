---
page_title: "nexgile_ticket_start Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether a ticket starts a thread, for whom and in which repository, as it is now.
---

# nexgile_ticket_start (Data Source)

Whether a ticket starts a thread, for whom and in which repository, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_ticket_start" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `assigned` (Boolean) Whether a ticket that is given to the agent starts a thread.
- `details` (Any) What the platform says besides, and nobody can set.
- `mentioned` (Boolean) Whether a comment that names the agent starts a thread.
- `people` (Set of String) The ids of the people who may start one besides.
- `repository_id` (String) The id of the repository that the thread works in.
- `roles` (Set of String) The roles whose people may start one.
