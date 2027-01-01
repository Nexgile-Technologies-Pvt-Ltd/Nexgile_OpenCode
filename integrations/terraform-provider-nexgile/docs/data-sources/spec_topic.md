---
page_title: "nexgile_spec_topic Data Source - nexgile"
subcategory: "Rules"
description: |-
  What else every project is asked about, as it is now.
---

# nexgile_spec_topic (Data Source)

What else every project is asked about, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_spec_topic" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `examples` (List of String) Examples of an answer.
- `question` (String) What every project is asked.
- `systems` (Set of String) For which kinds of system. Empty: for all.
- `words` (List of String) Words by which one sees that a text speaks of it.
