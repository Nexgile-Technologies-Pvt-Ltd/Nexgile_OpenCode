---
page_title: "nexgile_repository_wiki Data Source - nexgile"
subcategory: "Git"
description: |-
  The wiki of a repository: whether it is kept, how often, and for whom it is written, as it is now.
---

# nexgile_repository_wiki (Data Source)

The wiki of a repository: whether it is kept, how often, and for whom it is written, as it is now, whoever made it. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_repository_wiki" "x" {
  repository = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `repository`.
- `repository` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `audience` (String) Whom it is written for, in words.
- `details` (Any) What the platform says besides, and nobody can set.
- `is_on` (Boolean) Whether the repository has a wiki.
- `language` (String) The language, such as `en`.
- `left_out` (List of String) Folders and files that it says nothing of.
- `model` (String) The model that writes it. Empty: the one of the organisation’s connection.
- `monthly_usd` (Number) The most that the model may cost in a month (UTC), in US dollars.
- `pace` (String) How often it is written again: with each push, or at most once in this time.
