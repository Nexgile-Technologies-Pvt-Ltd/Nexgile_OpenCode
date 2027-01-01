---
page_title: "nexgile_knowledge_source Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Libraries whose files are read: how often, who may see them, and how much they are trusted, as it is now.
---

# nexgile_knowledge_source (Data Source)

Libraries whose files are read: how often, who may see them, and how much they are trusted, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_knowledge_source" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `only_projects` (Set of String) The ids of the projects that may use it. Empty: all.
- `originals` (String) Whether its files are copied, or stay where they are and only their text is kept.
- `people` (Set of String) With `people`: their ids.
- `readers` (String) Who may read its files: whoever may at the source, some people, or everybody here.
- `sync_every_minutes` (Number) After how many minutes it is read again.
- `trust` (String) How much its files count when another one says something else.
