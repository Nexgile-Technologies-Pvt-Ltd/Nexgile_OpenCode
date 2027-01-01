---
page_title: "nexgile_ticket_answers Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  What is written back to a ticket, as it is now.
---

# nexgile_ticket_answers (Data Source)

What is written back to a ticket, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_ticket_answers" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
- `questions` (Boolean) Its questions, and what was answered.
- `report` (Boolean) The report with the pull request at the end.
- `status` (Boolean) One comment that changes while the agent works.
