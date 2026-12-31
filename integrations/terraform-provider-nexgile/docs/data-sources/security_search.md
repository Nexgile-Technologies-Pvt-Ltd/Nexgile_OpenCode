---
page_title: "nexgile_security_search Data Source - nexgile"
subcategory: "Rules"
description: |-
  How often a repository is searched for weaknesses, slow places, code that nobody uses, missing tests and barriers, as it is now.
---

# nexgile_security_search (Data Source)

How often a repository is searched for weaknesses, slow places, code that nobody uses, missing tests and barriers, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_security_search" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `at_night` (Boolean) Whether what changed is searched each night.
- `before_version` (Boolean) Whether what changed is searched when a branch of a version gets a push.
- `details` (Any) What the platform says besides, and nobody can set.
- `each_month` (Boolean) Whether everything is searched each month.
- `limit_usd` (Number) What one search of everything may cost, in US dollars.
- `night_limit_usd` (Number) What one search of what changed may cost, in US dollars.
- `notes` (String) What a search should know: what is trusted, what can be reached from outside, what is accepted.
- `time_zone` (String) The time zone of the night, such as `Europe/Zurich`.
- `version_branches` (String) The branches of versions, such as `release/*`.
