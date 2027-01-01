---
page_title: "nexgile_ticket_answers Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  What is written back to a ticket.
---

# nexgile_ticket_answers (Resource)

What is written back to a ticket.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
resource "nexgile_ticket_answers" "this" {
  status    = true
  questions = true
  report    = false
}
```

## Schema

### Optional

- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `questions` (Boolean) Its questions, and what was answered.
- `report` (Boolean) The report with the pull request at the end.
- `status` (Boolean) One comment that changes while the agent works.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_ticket_answers.x org
```
