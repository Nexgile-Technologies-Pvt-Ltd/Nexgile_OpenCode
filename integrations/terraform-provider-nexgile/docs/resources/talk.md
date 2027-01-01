---
page_title: "nexgile_talk Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Who speaks in a talk with the agent, and for how long.
---

# nexgile_talk (Resource)

Who speaks in a talk with the agent, and for how long.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
# The answers in a talk with the agent are spoken in the browser only, and nobody talks for longer than half an hour in a day.
resource "nexgile_talk" "this" {
  minutes_per_day = 30
  place = {
    kind = "browser"
  }
}
```

## Schema

### Optional

- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `minutes_per_day`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `minutes_per_day` (Number) How many minutes each person may talk in a day. Empty: no limit. From 1 to 1,440.
- `place` (Object) Who speaks the answers in a talk with the agent.
  - `kind` (String, needed) Any connection that has a voice, one connection only, or the browser only. One of `any`, `connection` or `browser`.
  - `connection` (String) With `connection`: its short name. Only with `kind` = `connection`, and needed there.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_talk.x org
```
