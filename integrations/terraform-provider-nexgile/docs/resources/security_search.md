---
page_title: "nexgile_security_search Resource - nexgile"
subcategory: "Rules"
description: |-
  How often a repository is searched for weaknesses, slow places, code that nobody uses, missing tests and barriers.
---

# nexgile_security_search (Resource)

How often a repository is searched for weaknesses, slow places, code that nobody uses, missing tests and barriers. Every repository has these settings from the start.

The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
# Each search of a repository has settings of its own: weaknesses, slow_places, unused_code, missing_tests and barriers.
resource "nexgile_security_search" "shop" {
  name            = "acme/shop-demo weaknesses"
  at_night        = true
  time_zone       = "Europe/Zurich"
  night_limit_usd = 9
}
```

## Schema

### Optional

- `at_night` (Boolean) Whether what changed is searched each night.
- `before_version` (Boolean) Whether what changed is searched when a branch of a version gets a push.
- `each_month` (Boolean) Whether everything is searched each month.
- `id` (String) The id at the platform. Give it or `name`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `limit_usd` (Number) What one search of everything may cost, in US dollars. From 0.5 to 1,000.
- `name` (String) Which one it is, by its name. Give it or `id`.
- `night_limit_usd` (Number) What one search of what changed may cost, in US dollars. From 0.5 to 1,000.
- `notes` (String) What a search should know: what is trusted, what can be reached from outside, what is accepted. At most 20,000 characters.
- `time_zone` (String) The time zone of the night, such as `Europe/Zurich`. At most 64 characters.
- `version_branches` (String) The branches of versions, such as `release/*`. At most 200 characters.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_security_search.x "<name>"
```
