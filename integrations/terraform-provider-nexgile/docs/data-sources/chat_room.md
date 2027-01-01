---
page_title: "nexgile_chat_room Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  What a channel of a chat program is for, and who may start a thread there, as it is now.
---

# nexgile_chat_room (Data Source)

What a channel of a chat program is for, and who may start a thread there, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_chat_room" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `people` (Set of String) With `people`: their ids.
- `repository_id` (String) The id of the repository that a thread from this channel works in.
- `shows` (Object) What the agent writes into the channel.
  - `reports` (Boolean) Its reports.
  - `code` (Boolean) Lines of code.
  - `cost` (Boolean) What it cost.
  - `data` (Boolean) Answers about the sources of the organisation, with what everybody in the channel may see. Without it each goes to whoever asked, alone.
- `who` (String) Who may start a thread there: whoever has an account linked, editors, or some people.
