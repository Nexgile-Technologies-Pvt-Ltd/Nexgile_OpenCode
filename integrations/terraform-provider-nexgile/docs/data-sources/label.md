---
page_title: "nexgile_label Data Source - nexgile"
subcategory: "Rules"
description: |-
  Labels of files, and what agents may do with them, as it is now.
---

# nexgile_label (Data Source)

Labels of files, and what agents may do with them, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_label" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `asks` (Boolean) Whether a person is asked before a text that rests on such a file is shown to a project.
- `connections` (Set of String) With `connections`: the ids of the AI connections that may read it, and `nexgile` for the model of the platform.
- `details` (Any) What the platform says besides, and nobody can set.
- `origin` (String) Where it comes from: from here, or from the document system.
- `rule` (String) What agents may do with a file that has it. Empty: what holds for a file without a label.
