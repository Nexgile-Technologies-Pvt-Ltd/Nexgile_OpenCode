---
page_title: "nexgile_outside_actions Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  What an automation may do outside of the organisation.
---

# nexgile_outside_actions (Resource)

What an automation may do outside of the organisation.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
# What an agent may do in other systems, each time after a person said yes.
resource "nexgile_outside_actions" "this" {
  kinds = ["ticket_create", "ticket_comment"]
}
```

## Schema

### Optional

- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `kinds` (Set of String) What an automation may do outside of the organisation. Possible: `ticket_create`, `ticket_change`, `ticket_comment`, `page_change` and `feedback_answer`. At most 5.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_outside_actions.x org
```
