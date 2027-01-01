---
page_title: "nexgile_spec_term Data Source - nexgile"
subcategory: "Rules"
description: |-
  The words of the organisation: what they mean, and which ones not to use, as it is now.
---

# nexgile_spec_term (Data Source)

The words of the organisation: what they mean, and which ones not to use, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_spec_term" "x" {
  term = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `term`.
- `term` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `allowed` (List of String) Other words that are fine for it.
- `avoid` (List of String) Words not to use for it.
- `code_name` (String) What the code calls it.
- `details` (Any) What the platform says besides, and nobody can set.
- `exceptions` (List of String) Phrases that hold a word of `avoid` and are right as they are.
- `language` (String) The language of the word.
- `meaning` (String) What it means.
- `owner_user_id` (String) The id of the person who looks after it.
- `state` (String) Whether it is only proposed, or agreed.
