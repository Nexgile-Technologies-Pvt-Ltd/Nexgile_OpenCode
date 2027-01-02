---
page_title: "nexgile_talk Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Who speaks in a talk with the agent, and for how long, as it is now.
---

# nexgile_talk (Data Source)

Who speaks in a talk with the agent, and for how long, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_talk" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `minutes_per_day` (Number) How many minutes each person may talk in a day. Empty: no limit.
- `organization_id` (String) The id of the organisation.
- `place` (Object) Who speaks the answers in a talk with the agent.
  - `kind` (String) Any connection that has a voice, one connection only, or the browser only.
  - `connection` (String) With `connection`: its short name.
