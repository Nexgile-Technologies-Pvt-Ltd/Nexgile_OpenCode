---
page_title: "nexgile_wiki Resource - nexgile"
subcategory: "Git"
description: |-
  What all wikis of repositories together may cost.
---

# nexgile_wiki (Resource)

What all wikis of repositories together may cost.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_git:write`.

## Example Usage

```terraform
resource "nexgile_wiki" "this" {
  is_automatic = true
  monthly_usd  = 40
}
```

## Schema

### Optional

- `is_automatic` (Boolean) Whether a repository that is connected gets its wiki by itself.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `monthly_usd` (Number) The most that the model may cost in a month (UTC), in US dollars. From 0.5 to 10,000.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_wiki.x org
```
