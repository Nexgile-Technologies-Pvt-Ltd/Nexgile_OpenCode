---
page_title: "nexgile_ai_models Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Which model is used for “fast”, “standard” and “thorough”.
---

# nexgile_ai_models (Resource)

Which model is used for “fast”, “standard” and “thorough”.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
resource "nexgile_ai_connection" "ours" {
  slug            = "our-models"
  name            = "Our models"
  preset_id       = "deepseek"
  provider_type   = "pi"
  models          = ["deepseek-chat", "deepseek-reasoner"]
  default_model   = "deepseek-chat"
  api_key         = var.model_key
  workspace_scope = "all"
}

# Which model stands behind the three words that people choose from.
resource "nexgile_ai_models" "this" {
  models = {
    recommended = { connection = nexgile_ai_connection.ours.slug, model = "deepseek-chat" }
    strong      = { connection = nexgile_ai_connection.ours.slug, model = "deepseek-reasoner" }
    quick       = { connection = nexgile_ai_connection.ours.slug, model = "deepseek-chat" }
  }
}
```

## Schema

### Optional

- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `models`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `models` (Object) Which model is used for each of the three words. Empty: as the platform chooses.
  - `recommended` (Object, needed) For “standard”.
    - `connection` (String, needed) The short name of the connection.
    - `model` (String, needed) The name of the model. At most 200 characters.
  - `strong` (Object, needed) For “thorough”.
    - `connection` (String, needed) The short name of the connection.
    - `model` (String, needed) The name of the model. At most 200 characters.
  - `quick` (Object, needed) For “fast”.
    - `connection` (String, needed) The short name of the connection.
    - `model` (String, needed) The name of the model. At most 200 characters.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_ai_models.x org
```
