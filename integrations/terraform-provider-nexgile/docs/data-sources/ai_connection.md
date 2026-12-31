---
page_title: "nexgile_ai_connection Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Providers of AI models with their keys. A key can be written and never read, as it is now.
---

# nexgile_ai_connection (Data Source)

Providers of AI models with their keys. A key can be written and never read, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_ai_connection" "x" {
  slug = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `slug`.
- `slug` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `base_url` (String) The address of the provider, for one that has its own.
- `default_model` (String) The model that is used when nobody chose one.
- `details` (Any) What the platform says besides, and nobody can set.
- `model_details` (Map of Object) What a model can do and costs, by its name, for a provider that does not say it.
  - `context_window` (Number) How many tokens it can read.
  - `max_output_tokens` (Number) How many tokens it can write.
  - `reads_images` (Boolean) Whether it reads pictures.
  - `input_price` (Number) US dollars for a million tokens that it reads.
  - `output_price` (Number) US dollars for a million tokens that it writes.
  - `cached_input_price` (Number) US dollars for a million tokens that it reads again.
- `models` (List of String) The models that can be chosen. Empty: all of the provider.
- `name` (String) What people read as its name.
- `preset_id` (String) Which provider it is, such as `anthropic`.
- `provider_type` (String) How the provider is spoken to.
- `workspace_ids` (Set of String) With `selected`: the ids of the workspaces.
- `workspace_scope` (String) Whether every workspace may use it, or some.
