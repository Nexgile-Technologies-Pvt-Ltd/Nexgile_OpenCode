---
page_title: "nexgile_ai_models Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Which model is used for “fast”, “standard” and “thorough”, as it is now.
---

# nexgile_ai_models (Data Source)

Which model is used for “fast”, “standard” and “thorough”, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_ai_models" "this" {}
```

## Schema

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `models` (Object) Which model is used for each of the three words. Empty: as the platform chooses.
  - `recommended` (Object) For “standard”.
    - `connection` (String) The short name of the connection.
    - `model` (String) The name of the model.
  - `strong` (Object) For “thorough”.
    - `connection` (String) The short name of the connection.
    - `model` (String) The name of the model.
  - `quick` (Object) For “fast”.
    - `connection` (String) The short name of the connection.
    - `model` (String) The name of the model.
- `organization_id` (String) The id of the organisation.
