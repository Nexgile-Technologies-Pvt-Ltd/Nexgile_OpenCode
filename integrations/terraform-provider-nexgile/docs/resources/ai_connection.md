---
page_title: "nexgile_ai_connection Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Providers of AI models with their keys. A key can be written and never read.
---

# nexgile_ai_connection (Resource)

Providers of AI models with their keys. A key can be written and never read.

What the files leave out is what the platform takes then. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
resource "nexgile_ai_connection" "ours" {
  slug            = "our-models"
  name            = "Our models"
  preset_id       = "deepseek"
  provider_type   = "pi"
  models          = ["deepseek-chat"]
  default_model   = "deepseek-chat"
  api_key         = var.model_key
  workspace_scope = "all"
}
```

## Schema

### Required

- `name` (String) What people read as its name. At most 100 characters.
- `preset_id` (String) Which provider it is, such as `anthropic`.
- `provider_type` (String) How the provider is spoken to. One of `anthropic`, `pi` or `pi_compat`.
- `slug` (String) The short name in small letters that stays the same. Another one makes a new one and deletes the old one.
- `workspace_scope` (String) Whether every workspace may use it, or some. One of `all` or `selected`.

### Optional

- `api_key` (String, sensitive) The key of the provider. At most 4,096 characters. The state holds it; `api_key_wo` stands in no state.
- `api_key_wo` (String, write-only) As `api_key`, and it stands in no state and no plan. For Terraform and OpenTofu from 1.11 on. Raise `api_key_wo_version` to write it again.
- `api_key_wo_version` (Number) Any number. Another one writes `api_key_wo` again.
- `base_url` (String) The address of the provider, for one that has its own. At most 2,048 characters.
- `default_model` (String) The model that is used when nobody chose one. At most 200 characters.
- `model_details` (Map of Object) What a model can do and costs, by its name, for a provider that does not say it. Left out: `{}`.
  - `context_window` (Number) How many tokens it can read. From 4,096 to 100,000,000.
  - `max_output_tokens` (Number) How many tokens it can write. From 256 to 100,000,000.
  - `reads_images` (Boolean) Whether it reads pictures.
  - `input_price` (Number) US dollars for a million tokens that it reads. From 0 to 10,000.
  - `output_price` (Number) US dollars for a million tokens that it writes. From 0 to 10,000.
  - `cached_input_price` (Number) US dollars for a million tokens that it reads again. From 0 to 10,000.
- `models` (List of String) The models that can be chosen. Empty: all of the provider. At most 100. Left out: `[]`.
- `workspace_ids` (Set of String) With `selected`: the ids of the workspaces. At most 500. Left out: `[]`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `slug` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_ai_connection.x "<slug>"
```
