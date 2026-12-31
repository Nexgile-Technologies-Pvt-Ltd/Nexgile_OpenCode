---
page_title: "nexgile_chat_program Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Chat programs that are connected, as it is now.
---

# nexgile_chat_program (Data Source)

Chat programs that are connected, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_chat_program" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `is_paused` (Boolean) Whether it is paused.
