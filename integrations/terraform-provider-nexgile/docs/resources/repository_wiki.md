---
page_title: "nexgile_repository_wiki Resource - nexgile"
subcategory: "Git"
description: |-
  The wiki of a repository: whether it is kept, how often, and for whom it is written.
---

# nexgile_repository_wiki (Resource)

The wiki of a repository: whether it is kept, how often, and for whom it is written. Every repository has these settings from the start.

The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_git:write`.

## Example Usage

```terraform
resource "nexgile_repository_wiki" "shop" {
  repository  = "acme/shop-demo"
  is_on       = true
  pace        = "week"
  monthly_usd = 10
  audience    = "New colleagues"
  left_out    = ["vendor"]
}
```

## Schema

### Optional

- `audience` (String) Whom it is written for, in words.
- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `model`.
- `id` (String) The id at the platform. Give it or `repository`.
- `is_on` (Boolean) Whether the repository has a wiki.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `language` (String) The language, such as `en`. At most 35 characters.
- `left_out` (List of String) Folders and files that it says nothing of. At most 50.
- `model` (String) The model that writes it. Empty: the one of the organisation’s connection. At most 200 characters.
- `monthly_usd` (Number) The most that the model may cost in a month (UTC), in US dollars. From 0.5 to 10,000.
- `pace` (String) How often it is written again: with each push, or at most once in this time. One of `push`, `hour`, `day` or `week`.
- `repository` (String) Which one it is, by its name. Give it or `id`.

## Import

By its `repository` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_repository_wiki.x "<repository>"
```
