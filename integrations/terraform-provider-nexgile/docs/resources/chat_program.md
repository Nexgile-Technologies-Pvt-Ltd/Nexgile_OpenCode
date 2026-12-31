---
page_title: "nexgile_chat_program Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Chat programs that are connected.
---

# nexgile_chat_program (Resource)

Chat programs that are connected. A chat program asks the person who connects it, in the browser.

The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
resource "nexgile_chat_program" "ours" {
  name      = "Acme chat"
  is_paused = false
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `is_paused` (Boolean) Whether it is paused.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `name` (String) Which one it is, by its name. Give it or `id`.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_chat_program.x "<name>"
```
