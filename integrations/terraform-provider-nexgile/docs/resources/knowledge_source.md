---
page_title: "nexgile_knowledge_source Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Libraries whose files are read: how often, who may see them, and how much they are trusted.
---

# nexgile_knowledge_source (Resource)

Libraries whose files are read: how often, who may see them, and how much they are trusted. A library is added on the page, which counts first what would be copied; and a person says when files go for good, or with their library.

The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
# The page connects it; the file says how often it is read and who may read it.
resource "nexgile_knowledge_source" "handbook" {
  name               = "Handbook"
  sync_every_minutes = 240
  readers            = "everyone"
}
```

## Schema

### Optional

- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `only_projects`, `readers`, `sync_every_minutes` and `trust`.
- `id` (String) The id at the platform. Give it or `name`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `name` (String) The name of the library. At most 100 characters.
- `only_projects` (Set of String) The ids of the projects that may use it. Empty: all. At most 1,000.
- `originals` (String) Whether its files are copied, or stay where they are and only their text is kept. One of `copied` or `at_source`.
- `people` (Set of String) With `people`: their ids. Such as `nexgile_member.x.user_id`. At most 1,000.
- `readers` (String) Who may read its files: whoever may at the source, some people, or everybody here. One of `source`, `people` or `everyone`.
- `sync_every_minutes` (Number) After how many minutes it is read again. From 15 to 1,440.
- `trust` (String) How much its files count when another one says something else. One of `approved`, `working` or `conversation`.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_knowledge_source.x "<name>"
```
