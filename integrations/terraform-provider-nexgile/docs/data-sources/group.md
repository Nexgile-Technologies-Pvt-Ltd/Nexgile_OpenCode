---
page_title: "nexgile_group Data Source - nexgile"
subcategory: "People"
description: |-
  Groups of people, as it is now.
---

# nexgile_group (Data Source)

Groups of people, as it is now, whoever made it. The token needs the scope `settings_people:read`.

## Example Usage

```terraform
data "nexgile_group" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `description` (String) What it is for, in a sentence.
- `details` (Any) What the platform says besides, and nobody can set.
- `people` (Set of String) The ids of the people in the group.
