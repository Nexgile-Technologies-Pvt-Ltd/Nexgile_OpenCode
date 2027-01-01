---
page_title: "nexgile_person_source Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Whether agents use a system with the account of each person, as it is now.
---

# nexgile_person_source (Data Source)

Whether agents use a system with the account of each person, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_person_source" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `mode` (String) Whether everybody works with an own account only, or the one of the workspace does too.
- `unattended` (Boolean) Whether work that nobody waits for, such as a schedule, goes out with the account of its owner.
