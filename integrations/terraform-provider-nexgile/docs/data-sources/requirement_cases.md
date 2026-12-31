---
page_title: "nexgile_requirement_cases Data Source - nexgile"
subcategory: "Rules"
description: |-
  Which cases every requirement is asked about, as it is now.
---

# nexgile_requirement_cases (Data Source)

Which cases every requirement is asked about, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_requirement_cases" "this" {}
```

## Schema

### Read-Only

- `cases` (List of Object) The cases that every requirement is asked about. Empty: the ones that come with the platform.
  - `id` (String) A short name in small letters that stays the same.
  - `on` (Boolean) Whether it is asked about.
  - `name` (String) What people read as its name.
  - `question` (String) The question.
  - `example` (String) An example of an answer.
  - `not_needed` (String) When it does not have to be answered.
- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
